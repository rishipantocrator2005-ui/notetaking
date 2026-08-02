import express from 'express';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import path from 'path';
import { promises as fs } from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import Note from './models/note.model.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = process.env.PORT || 4002;
const mongoUrl = process.env.MONGO_URL;
const frontendPath = path.join(__dirname, '..', 'frontend');
const dataPath = path.join(__dirname, 'data', 'notes.json');

let storageMode = 'mongo';

function hasUsableMongoUrl(url) {
  return Boolean(url) && !/<[^>]+>/.test(url);
}

function timeoutAfter(ms, message) {
  return new Promise((_, reject) => {
    setTimeout(() => reject(new Error(message)), ms);
  });
}

async function readFileNotes() {
  try {
    const notesJson = await fs.readFile(dataPath, 'utf8');
    return JSON.parse(notesJson);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }

    throw error;
  }
}

async function writeFileNotes(notes) {
  await fs.mkdir(path.dirname(dataPath), { recursive: true });
  await fs.writeFile(dataPath, JSON.stringify(notes, null, 2));
}

function validateNotePayload(payload) {
  const title = payload.title?.trim();
  const content = payload.content?.trim();

  if (!title || !content) {
    const error = new Error('Title and content are required');
    error.status = 400;
    throw error;
  }

  return { title, content };
}

async function listNotes() {
  if (storageMode === 'mongo') {
    return Note.find().sort({ updatedAt: -1 });
  }

  const notes = await readFileNotes();
  return notes.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
}

async function createNote(payload) {
  const noteData = validateNotePayload(payload);

  if (storageMode === 'mongo') {
    return Note.create(noteData);
  }

  const notes = await readFileNotes();
  const now = new Date().toISOString();
  const note = {
    _id: crypto.randomUUID(),
    ...noteData,
    createdAt: now,
    updatedAt: now,
  };

  notes.unshift(note);
  await writeFileNotes(notes);
  return note;
}

async function getNote(noteId) {
  if (storageMode === 'mongo') {
    return Note.findById(noteId);
  }

  const notes = await readFileNotes();
  return notes.find((note) => note._id === noteId) || null;
}

async function updateNote(noteId, payload) {
  const updates = {};

  if (payload.title !== undefined) {
    updates.title = payload.title.trim();
  }

  if (payload.content !== undefined) {
    updates.content = payload.content.trim();
  }

  if (updates.title === '' || updates.content === '') {
    const error = new Error('Title and content cannot be empty');
    error.status = 400;
    throw error;
  }

  if (storageMode === 'mongo') {
    return Note.findByIdAndUpdate(noteId, updates, {
      new: true,
      runValidators: true,
    });
  }

  const notes = await readFileNotes();
  const noteIndex = notes.findIndex((note) => note._id === noteId);

  if (noteIndex === -1) {
    return null;
  }

  notes[noteIndex] = {
    ...notes[noteIndex],
    ...updates,
    updatedAt: new Date().toISOString(),
  };

  await writeFileNotes(notes);
  return notes[noteIndex];
}

async function deleteNote(noteId) {
  if (storageMode === 'mongo') {
    return Note.findByIdAndDelete(noteId);
  }

  const notes = await readFileNotes();
  const note = notes.find((item) => item._id === noteId);

  if (!note) {
    return null;
  }

  await writeFileNotes(notes.filter((item) => item._id !== noteId));
  return note;
}

app.use(express.json());

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }

  next();
});

app.get('/api/health', (req, res) => {
  res.json({ message: 'Notes API is running', storage: storageMode });
});

app.get('/api/notes', async (req, res, next) => {
  try {
    const notes = await listNotes();
    res.json(notes);
  } catch (error) {
    next(error);
  }
});

app.post('/api/notes', async (req, res, next) => {
  try {
    const note = await createNote(req.body);
    res.status(201).json(note);
  } catch (error) {
    next(error);
  }
});

app.get('/api/notes/:id', async (req, res, next) => {
  try {
    const note = await getNote(req.params.id);

    if (!note) {
      return res.status(404).json({ message: 'Note not found' });
    }

    res.json(note);
  } catch (error) {
    next(error);
  }
});

app.patch('/api/notes/:id', async (req, res, next) => {
  try {
    const note = await updateNote(req.params.id, req.body);

    if (!note) {
      return res.status(404).json({ message: 'Note not found' });
    }

    res.json(note);
  } catch (error) {
    next(error);
  }
});

app.delete('/api/notes/:id', async (req, res, next) => {
  try {
    const note = await deleteNote(req.params.id);

    if (!note) {
      return res.status(404).json({ message: 'Note not found' });
    }

    res.sendStatus(204);
  } catch (error) {
    next(error);
  }
});

app.use(express.static(frontendPath));

app.use((error, req, res, next) => {
  if (error.status) {
    return res.status(error.status).json({ message: error.message });
  }

  if (error.name === 'ValidationError') {
    return res.status(400).json({ message: error.message });
  }

  if (error.name === 'CastError') {
    return res.status(400).json({ message: 'Invalid note id' });
  }

  console.error(error);
  res.status(500).json({ message: 'Internal server error' });
});

async function startServer() {
  if (hasUsableMongoUrl(mongoUrl)) {
    const mongoConnection = mongoose.connect(mongoUrl, {
      serverSelectionTimeoutMS: 3000,
    });

    try {
      await Promise.race([
        mongoConnection,
        timeoutAfter(2000, 'MongoDB connection timed out'),
      ]);
      storageMode = 'mongo';
      console.log('connected to mongodb');
    } catch (error) {
      storageMode = 'file';
      console.warn(`mongodb unavailable, using local file storage: ${error.message}`);
      mongoConnection.catch(() => {});
    }
  } else {
    storageMode = 'file';
    console.warn('MONGO_URL is missing or incomplete, using local file storage');
  }

  if (storageMode === 'file') {
    await writeFileNotes(await readFileNotes());
  }

  app.listen(port, () => {
    console.log(`server is running on ${port}`);
  });
}

startServer().catch((error) => {
  console.error('error starting server', error.message);
  process.exit(1);
});
