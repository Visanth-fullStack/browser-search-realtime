const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // Method to invoke search in main process
  searchWeb: (query) => ipcRenderer.invoke('search-web', query),

  // Method to trigger AI completion
  askAI: (prompt, config) => ipcRenderer.send('ask-ai', { prompt, config }),

  // Subscriptions for streaming chunks
  onAIChunk: (callback) => {
    ipcRenderer.on('ai-chunk', (event, data) => callback(data));
  },
  
  onAIDone: (callback) => {
    ipcRenderer.on('ai-done', (event) => callback());
  },
  
  onAIError: (callback) => {
    ipcRenderer.on('ai-error', (event, data) => callback(data));
  },

  // Cleanup listeners to prevent duplicates
  removeListeners: () => {
    ipcRenderer.removeAllListeners('ai-chunk');
    ipcRenderer.removeAllListeners('ai-done');
    ipcRenderer.removeAllListeners('ai-error');
  },

  // Get system audio loopback capture source ID
  getSystemAudioSourceId: () => ipcRenderer.invoke('get-system-audio-source-id'),

  // Transcribe system audio array buffer
  transcribeAudio: (arrayBuffer, groqKey) => ipcRenderer.invoke('transcribe-audio', { arrayBuffer, groqKey }),

  // Get environment config fallback (e.g. from .env)
  getEnvConfig: () => ipcRenderer.invoke('get-env-config')
});
