const { app, BrowserWindow, ipcMain, desktopCapturer } = require('electron');
const path = require('path');
const fs = require('fs');
const cheerio = require('cheerio');

// Auto-load .env file from project root if present
try {
  const envPath = path.join(__dirname, '.env');
  if (fs.existsSync(envPath)) {
    const envContent = fs.readFileSync(envPath, 'utf8');
    envContent.split(/\r?\n/).forEach(line => {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) {
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx !== -1) {
          const key = trimmed.slice(0, eqIdx).trim();
          let val = trimmed.slice(eqIdx + 1).trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
          }
          if (!process.env[key]) {
            process.env[key] = val;
          }
        }
      }
    });
    console.log('[Env] Successfully loaded environment configuration from .env');
  }
} catch (e) {
  console.warn('[Env] Failed to read .env file:', e.message);
}

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 500,
    height: 750,
    minWidth: 400,
    minHeight: 500,
    frame: true,
    titleBarStyle: 'default',
    alwaysOnTop: true, // Core setting for always-on-top
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    },
    icon: path.join(__dirname, 'renderer', 'icon.png') // Add fallback if icon not present
  });

  // Activate Stealth Mode: Prevents capture on screen sharing (Zoom, Meet, Teams, OBS, etc.)
  mainWindow.setContentProtection(true);

  // Lock always-on-top to screen-saver level to stay on top of full-screen calls and applications
  mainWindow.setAlwaysOnTop(true, 'screen-saver');

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // Open dev tools for debugging if needed, can be closed for production
  // mainWindow.webContents.openDevTools();
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// IPC Handler for Web Search (DuckDuckGo HTML Scraper)
ipcMain.handle('search-web', async (event, query) => {
  console.log(`[Search] Querying DuckDuckGo HTML for: "${query}"`);
  try {
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      }
    });

    if (!response.ok) {
      throw new Error(`DuckDuckGo returned status ${response.status}`);
    }

    const html = await response.text();
    const $ = cheerio.load(html);
    const results = [];

    $('.result').each((i, el) => {
      if (i >= 5) return; // Top 5 results
      const titleEl = $(el).find('.result__title a');
      const snippetEl = $(el).find('.result__snippet');

      const title = titleEl.text().trim();
      const url = titleEl.attr('href');
      const snippet = snippetEl.text().trim();

      if (title && url) {
        // Clean URL (DuckDuckGo redirects sometimes)
        let cleanUrl = url;
        if (url.includes('uddg=')) {
          const match = url.match(/uddg=([^&]+)/);
          if (match) {
            cleanUrl = decodeURIComponent(match[1]);
          }
        }
        results.push({ title, url: cleanUrl, snippet });
      }
    });

    console.log(`[Search] Found ${results.length} organic search results.`);
    return { success: true, results };
  } catch (error) {
    console.error(`[Search Error]`, error);
    return { success: false, error: error.message };
  }
});

// IPC Handler for streaming AI completions
ipcMain.on('ask-ai', async (event, { prompt, config }) => {
  const { nimKey, nimModel } = config;

  console.log(`[AI Request] Requesting NVIDIA NIM completion...`);

  try {
    if (!nimKey) {
      throw new Error("NVIDIA NIM API Key is missing. Please configure it in Settings (Gear Icon).");
    }

    const url = 'https://integrate.api.nvidia.com/v1/chat/completions';
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${nimKey}`,
        'Accept': 'text/event-stream'
      },
      body: JSON.stringify({
        model: nimModel || 'meta/llama-3.1-8b-instruct',
        messages: [{ role: 'user', content: prompt }],
        stream: true,
        temperature: 0.2,
        max_tokens: 1024
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`NVIDIA NIM API Error (${response.status}): ${errText}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');

      for (let i = 0; i < lines.length - 1; i++) {
        const line = lines[i].trim();
        if (line.startsWith('data: ')) {
          const dataStr = line.slice(6).trim();
          if (dataStr === '[DONE]') {
            continue;
          }
          try {
            const json = JSON.parse(dataStr);
            const text = json.choices?.[0]?.delta?.content;
            if (text) {
              event.sender.send('ai-chunk', { text });
            }
          } catch (e) {
            // Partial JSON, leave in buffer to aggregate
          }
        }
      }
      buffer = lines[lines.length - 1];
    }

    event.sender.send('ai-done');
  } catch (error) {
    console.error(`[AI Error]`, error);
    event.sender.send('ai-error', { error: error.message });
  }
});

// IPC Handler to query system audio loopback capture source ID (Windows screen source)
ipcMain.handle('get-system-audio-source-id', async () => {
  console.log(`[Audio] Querying system audio sources...`);
  try {
    const sources = await desktopCapturer.getSources({ types: ['screen'] });
    // Primary screen captures system audio loopback on Windows
    return sources[0]?.id || null;
  } catch (error) {
    console.error(`[Audio Error] Failed to get system audio sources:`, error);
    return null;
  }
});

// IPC Handler to query default environment config (e.g. from .env)
ipcMain.handle('get-env-config', () => {
  return {
    groqKey: process.env.GROQ_API_KEY || '',
    nimKey: process.env.NVIDIA_NIM_KEY || ''
  };
});

// IPC Handler to upload audio segment and transcribe with Groq API Fast Whisper
ipcMain.handle('transcribe-audio', async (event, { arrayBuffer, groqKey }) => {
  const startTime = Date.now();
  console.log(`[Audio] Received audio buffer of size: ${arrayBuffer.byteLength} bytes`);
  try {
    const key = (groqKey && groqKey.trim()) ? groqKey.trim() : (process.env.GROQ_API_KEY || '').trim();
    if (!key) {
      throw new Error("Groq API Key is missing. Please configure it in settings or in your .env file.");
    }

    const formData = new FormData();
    const audioBlob = new Blob([arrayBuffer], { type: 'audio/webm' });
    formData.append('file', audioBlob, 'audio.webm');
    formData.append('model', 'whisper-large-v3-turbo');
    formData.append('language', 'en'); // Skip language identification pass (~150-250ms speedup)
    formData.append('temperature', '0'); // Force fast deterministic greedy decoding
    formData.append('response_format', 'json');

    console.log(`[Audio] Transcribing with Groq Fast Whisper (language=en, temp=0)...`);
    const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${key}`
      },
      body: formData
    });

    if (!response.ok) {
      const errText = await response.text();
      let errorMsg = `Groq API Error (${response.status}): ${errText}`;
      try {
        const parsed = JSON.parse(errText);
        if (parsed?.error?.message) {
          errorMsg = `Groq API Error (${response.status}): ${parsed.error.message}`;
        }
      } catch (e) {}
      throw new Error(errorMsg);
    }

    const data = await response.json();
    const elapsedMs = Date.now() - startTime;
    console.log(`[Audio] Transcribed in ${elapsedMs}ms: "${data.text || ''}"`);
    return { success: true, text: data.text || "" };
  } catch (error) {
    console.error(`[Audio Error] Transcription failed:`, error);
    return { success: false, error: error.message };
  }
});




