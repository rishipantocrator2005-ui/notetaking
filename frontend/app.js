const noteList = document.querySelector('#noteList');
const noteForm = document.querySelector('#noteForm');
const titleInput = document.querySelector('#titleInput');
const contentInput = document.querySelector('#contentInput');
const searchInput = document.querySelector('#searchInput');
const newNoteButton = document.querySelector('#newNoteButton');
const voiceButton = document.querySelector('#voiceButton');
const voiceStatus = document.querySelector('#voiceStatus');
const deleteButton = document.querySelector('#deleteButton');
const toast = document.querySelector('#toast');

let notes = [];
let selectedNoteId = null;
let toastTimer = null;
let recognition = null;
let isListening = false;

function showToast(message) {
  window.clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add('visible');

  toastTimer = window.setTimeout(() => {
    toast.classList.remove('visible');
  }, 2600);
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
    ...options,
  });

  if (!response.ok) {
    let message = 'Request failed';

    try {
      const body = await response.json();
      message = body.message || message;
    } catch {
      message = response.statusText || message;
    }

    throw new Error(message);
  }

  if (response.status === 204) {
    return null;
  }

  return response.json();
}

function noteMatchesSearch(note, query) {
  const text = `${note.title} ${note.content}`.toLowerCase();
  return text.includes(query.toLowerCase());
}

function renderNotes() {
  const query = searchInput.value.trim();
  const visibleNotes = query ? notes.filter((note) => noteMatchesSearch(note, query)) : notes;

  noteList.innerHTML = '';

  if (visibleNotes.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'note-empty';
    empty.textContent = query ? 'No matching notes.' : 'No notes yet.';
    noteList.append(empty);
    return;
  }

  visibleNotes.forEach((note) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `note-item${note._id === selectedNoteId ? ' active' : ''}`;
    button.addEventListener('click', () => selectNote(note._id));

    const title = document.createElement('div');
    title.className = 'note-title';
    title.textContent = note.title || 'Untitled note';

    const preview = document.createElement('div');
    preview.className = 'note-preview';
    preview.textContent = note.content || 'Empty note';

    button.append(title, preview);
    noteList.append(button);
  });
}

function selectNote(noteId) {
  const note = notes.find((item) => item._id === noteId);

  if (!note) {
    selectedNoteId = null;
    titleInput.value = '';
    contentInput.value = '';
    deleteButton.disabled = true;
    renderNotes();
    return;
  }

  selectedNoteId = note._id;
  titleInput.value = note.title;
  contentInput.value = note.content;
  deleteButton.disabled = false;
  renderNotes();
}

function startNewNote() {
  selectedNoteId = null;
  titleInput.value = '';
  contentInput.value = '';
  deleteButton.disabled = true;
  titleInput.focus();
  renderNotes();
}

async function loadNotes() {
  try {
    notes = await requestJson('/api/notes');
    selectNote(notes[0]?._id || null);
  } catch (error) {
    showToast(error.message);
  }
}

async function saveNote(event) {
  event.preventDefault();

  const payload = {
    title: titleInput.value.trim(),
    content: contentInput.value.trim(),
  };

  if (!payload.title || !payload.content) {
    showToast('Title and content are required.');
    return;
  }

  try {
    const savedNote = selectedNoteId
      ? await requestJson(`/api/notes/${selectedNoteId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        })
      : await requestJson('/api/notes', {
          method: 'POST',
          body: JSON.stringify(payload),
        });

    const existingIndex = notes.findIndex((note) => note._id === savedNote._id);

    if (existingIndex >= 0) {
      notes[existingIndex] = savedNote;
    } else {
      notes.unshift(savedNote);
    }

    notes.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
    selectNote(savedNote._id);
    showToast('Saved.');
  } catch (error) {
    showToast(error.message);
  }
}

async function deleteSelectedNote() {
  if (!selectedNoteId) {
    return;
  }

  const noteTitle = titleInput.value.trim() || 'this note';
  const confirmed = window.confirm(`Delete "${noteTitle}"?`);

  if (!confirmed) {
    return;
  }

  try {
    await requestJson(`/api/notes/${selectedNoteId}`, {
      method: 'DELETE',
    });

    notes = notes.filter((note) => note._id !== selectedNoteId);
    selectNote(notes[0]?._id || null);
    showToast('Deleted.');
  } catch (error) {
    showToast(error.message);
  }
}

function setVoiceStatus(message, active = false) {
  voiceStatus.textContent = message;
  voiceStatus.classList.toggle('active', active);
}

function appendToContent(text) {
  const currentContent = contentInput.value.trim();
  contentInput.value = currentContent ? `${currentContent}\n${text}` : text;
  contentInput.focus();
}

function runVoiceCommand(rawTranscript) {
  const transcript = rawTranscript.trim();
  const command = transcript.toLowerCase();

  setVoiceStatus(`Heard: "${transcript}"`, true);

  if (command === 'new note' || command === 'create note' || command === 'add note') {
    startNewNote();
    showToast('New note ready.');
    return;
  }

  if (command === 'save note' || command === 'save') {
    noteForm.requestSubmit();
    return;
  }

  if (command === 'delete note' || command === 'delete') {
    deleteSelectedNote();
    return;
  }

  if (command === 'clear search') {
    searchInput.value = '';
    renderNotes();
    showToast('Search cleared.');
    return;
  }

  if (command.startsWith('search ')) {
    searchInput.value = transcript.slice(7).trim();
    renderNotes();
    showToast('Search updated.');
    return;
  }

  if (command.startsWith('title ')) {
    titleInput.value = transcript.slice(6).trim();
    titleInput.focus();
    return;
  }

  if (command.startsWith('content ')) {
    appendToContent(transcript.slice(8).trim());
    return;
  }

  if (command.startsWith('write ')) {
    appendToContent(transcript.slice(6).trim());
    return;
  }

  appendToContent(transcript);
}

function setupVoiceCommands() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  if (!SpeechRecognition) {
    voiceButton.disabled = true;
    setVoiceStatus('Voice commands are not supported in this browser.');
    return;
  }

  recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = false;
  recognition.lang = 'en-US';

  recognition.addEventListener('start', () => {
    isListening = true;
    voiceButton.classList.add('listening');
    setVoiceStatus('Listening...', true);
  });

  recognition.addEventListener('end', () => {
    isListening = false;
    voiceButton.classList.remove('listening');
    setVoiceStatus('Voice paused. Press Mic to speak again.');
  });

  recognition.addEventListener('error', (event) => {
    const message = event.error === 'not-allowed'
      ? 'Microphone permission was blocked.'
      : `Voice error: ${event.error}`;

    showToast(message);
    setVoiceStatus(message);
  });

  recognition.addEventListener('result', (event) => {
    const latestResult = event.results[event.results.length - 1];
    const transcript = latestResult[0]?.transcript || '';

    if (transcript.trim()) {
      runVoiceCommand(transcript);
    }
  });
}

function toggleVoiceCommands() {
  if (!recognition) {
    return;
  }

  if (isListening) {
    recognition.stop();
    return;
  }

  recognition.start();
}

noteForm.addEventListener('submit', saveNote);
newNoteButton.addEventListener('click', startNewNote);
voiceButton.addEventListener('click', toggleVoiceCommands);
deleteButton.addEventListener('click', deleteSelectedNote);
searchInput.addEventListener('input', renderNotes);

setupVoiceCommands();
deleteButton.disabled = true;
loadNotes();
