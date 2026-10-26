// DOM Elements
const chatViewport = document.getElementById('chatViewport');
const messagesList = document.getElementById('messagesList');
const welcomeCard = document.getElementById('welcomeCard');
const questionInput = document.getElementById('questionInput');
const statusGlow = document.getElementById('statusGlow');
const statusText = document.getElementById('statusText');
const searchIndicator = document.getElementById('searchIndicator');
const searchProgressText = document.getElementById('searchProgressText');
const searchResultsList = document.getElementById('searchResultsList');
const searchBadge = document.getElementById('searchBadge');

// Modal Elements
const settingsModal = document.getElementById('settingsModal');
const openSettingsBtn = document.getElementById('openSettingsBtn');
const closeSettingsBtn = document.getElementById('closeSettingsBtn');
const cancelSettingsBtn = document.getElementById('cancelSettingsBtn');
const saveSettingsBtn = document.getElementById('saveSettingsBtn');
const nimKey = document.getElementById('nimKey');
const nimModel = document.getElementById('nimModel');
const groqKey = document.getElementById('groqKey');
const groqModel = document.getElementById('groqModel');
const searchToggle = document.getElementById('searchToggle');

// Voice DOM Elements
const voiceToggleBtn = document.getElementById('voiceToggleBtn');
const voiceToggleDot = document.getElementById('voiceToggleDot');
const voiceToggleText = document.getElementById('voiceToggleText');
const stopBtn = document.getElementById('stopBtn');

// State Variables
let config = {
  nimKey: '',
  nimModel: 'meta/llama-3.1-8b-instruct',
  groqKey: '',
  groqModel: 'openai/gpt-oss-120b',
  searchEnabled: true
};
let currentAbortController = null;
let isGenerating = false;

// Voice Capture & Silence Detection State
let isListening = false;
let audioStream = null;
let audioContext = null;
let analyser = null;
let audioDelayNode = null;
let audioDestNode = null;
let mediaRecorder = null;
let isRecordingSegment = false;
let audioChunks = [];
let hasSpoken = false;
let silenceStartTime = null;
let sustainedSpeechStart = null;
let animationFrameId = null;

const SILENCE_THRESHOLD = 0.015; // Volume threshold for speaking detection (RMS amplitude)
const SILENCE_DURATION = 1500; // 450ms of silence to trigger submission (optimized for responsive turn-taking)

// Streaming & Pacing State
let typingQueue = [];
let typingActive = false;
let wordCounter = 0;
let isStreamFinished = false;
let accumulatedText = "";
let currentBubbleContentElement = null;
let currentCursorElement = null;
let currentSearchContext = "";

// Short-term memory state
let sessionState = {
  chatHistory: [], // Array of { role: 'user' | 'assistant', content: string }
  lastQuestion: '' // Text of the last question asked
};

// Initialize App
document.addEventListener('DOMContentLoaded', async () => {
  await loadConfig();
  setupEventListeners();
  autoResizeInput();
});

// Load Config from LocalStorage
async function loadConfig() {
  const saved = localStorage.getItem('candidate_ai_config');
  if (saved) {
    try {
      config = { ...config, ...JSON.parse(saved) };
      // Auto-migrate deprecated/inaccessible model name if still present
      if (config.groqModel === 'llama-3.3-70b-versatile' || config.groqModel === 'llama-3.1-8b-instant') {
        config.groqModel = 'openai/gpt-oss-120b';
        localStorage.setItem('candidate_ai_config', JSON.stringify(config));
      }
    } catch (e) {
      console.error("Failed to parse config", e);
    }
  }

  // Fallback to environment configuration (e.g., .env) if keys not yet in localStorage
  if (window.electronAPI && window.electronAPI.getEnvConfig) {
    try {
      const envKeys = await window.electronAPI.getEnvConfig();
      if (!config.groqKey && envKeys?.groqKey) {
        config.groqKey = envKeys.groqKey;
      }
      if (!config.nimKey && envKeys?.nimKey) {
        config.nimKey = envKeys.nimKey;
      }
    } catch (e) {
      console.warn("Could not load env config", e);
    }
  }

  // Populate UI inputs
  nimKey.value = config.nimKey || '';
  nimModel.value = config.nimModel || 'meta/llama-3.1-8b-instruct';
  groqKey.value = config.groqKey || '';
  groqModel.value = config.groqModel || 'openai/gpt-oss-120b';
  searchToggle.checked = config.searchEnabled !== false;
}

// Setup all DOM and click handlers
function setupEventListeners() {
  // Input Auto-grow
  questionInput.addEventListener('input', autoResizeInput);

  // Buttons
  openSettingsBtn.addEventListener('click', () => settingsModal.classList.remove('hidden'));

  const closeModal = () => settingsModal.classList.add('hidden');
  closeSettingsBtn.addEventListener('click', closeModal);
  cancelSettingsBtn.addEventListener('click', closeModal);

  // Save Settings
  saveSettingsBtn.addEventListener('click', () => {
    config.nimKey = nimKey.value.trim();
    config.nimModel = nimModel.value.trim();
    config.groqKey = groqKey.value.trim();
    config.groqModel = groqModel.value.trim();
    config.searchEnabled = searchToggle.checked;

    localStorage.setItem('candidate_ai_config', JSON.stringify(config));
    closeModal();

    // Quick success effect on status glow
    updateStatus('active', 'Configurations Saved');
    setTimeout(() => updateStatus('idle', 'Awaiting Question'), 1200);
  });

  // Voice Toggle click listener
  voiceToggleBtn.addEventListener('click', () => {
    toggleVoiceCopilot();
  });

  // Stop Button click listener
  if (stopBtn) {
    stopBtn.addEventListener('click', () => {
      console.log("[User] Manual stop requested.");
      abortGeneration();
    });
  }


  // Quick prompt buttons
  document.querySelectorAll('.quick-prompt-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const question = btn.getAttribute('data-question');
      questionInput.value = question;
      autoResizeInput();
      submitQuestion();
    });
  });
}

// Textarea auto-resize logic
function autoResizeInput() {
  questionInput.style.height = 'auto';
  questionInput.style.height = (questionInput.scrollHeight) + 'px';
  // Adjust input glowing outline
  const pct = questionInput.value.length > 0 ? '100%' : '0%';
  document.querySelector('.input-glow-bar').style.width = pct;
}

// Update app active state status in Header
function updateStatus(state, text) {
  if (statusGlow) statusGlow.className = 'status-indicator ' + state;
  if (statusText) statusText.textContent = text;
}

// Helper to classify follow-up questions
async function classifyFollowUp(newQuery) {
  if (sessionState.chatHistory.length === 0) return 'new';
  if (!config.groqKey) return 'new';

  const trimmed = newQuery.trim().toLowerCase();

  // Instant heuristic fast-path 1: detect common conversational follow-ups in 0ms without waiting for network call
  const quickFollowUpStarters = [
    'why is that', 'why so', 'why does that', 'why did',
    'how come', 'how does that work', 'how can we optimize',
    'can we optimize', 'can you optimize', 'optimize that',
    'can you explain that', 'explain that', 'explain why', 'explain how',
    'what does that mean', 'what about that', 'elaborate on that',
    'show me that', 'show that', 'can we fix that', 'can you elaborate',
    'and then', 'what next', 'how so', 'why', 'what else',
    'give an example', 'give another example', 'show me an example',
    'any other way', 'is there another'
  ];
  if (quickFollowUpStarters.some(starter => trimmed.startsWith(starter))) {
    console.log(`[Classifier] Fast-path heuristic detected follow-up: "${newQuery}"`);
    return 'follow-up';
  }

  // Instant heuristic fast-path 2: detect standalone question structures that contain no backward-referring pronouns
  const standaloneStarters = [
    'what is', 'what are', 'how does', 'how do', 'tell me about',
    'explain the concept', 'can you define', 'define', 'difference between',
    'compare', 'implement', 'write a', 'how to configure', 'what happens when',
    'which is better', 'what would happen', 'describe how'
  ];
  const hasRelativePronoun = /\b(it|that|this|those|them|above|previous|mentioned|latter|former)\b/i.test(trimmed);
  if (!hasRelativePronoun && standaloneStarters.some(starter => trimmed.startsWith(starter))) {
    console.log(`[Classifier] Fast-path heuristic detected standalone question: "${newQuery}"`);
    return 'new';
  }

  // Fallback to configured model with tight 1200ms timeout
  const modelToUse = config.groqModel || 'openai/gpt-oss-120b';
  console.log(`Classifying follow-up for query using model ${modelToUse}: "${newQuery}"`);

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 1200); // 1.2s tight timeout

    const url = 'https://api.groq.com/openai/v1/chat/completions';
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.groqKey}`
      },
      body: JSON.stringify({
        model: modelToUse,
        messages: [
          {
            role: 'system',
            content: `You are an elite, highly precise semantic query classifier. Your job is to determine whether the user's new query is a direct follow-up/continuation of the previous conversation or a completely new/standalone technical question.

Instructions:
1. IGNORE polite introductory filler, pleasantries, transitions, or transcription noise (e.g., "Thank you", "Okay", "Great", "Now", "Please describe").
2. Identify the core semantic subject of the new query.
3. Check if the query is a "follow-up":
   - It is a "follow-up" ONLY if it lacks a standalone subject, or explicitly refers to, asks to modify, clarify, or expand on the specific code, solution, or topic discussed in the immediate previous turn (e.g. asking "Why is that?", "Can we optimize it?", "Explain the second line of code").
   - It is "new" if it introduces a fresh technical question, problem, command, framework, or topic, even if it is within the same general domain.

Reply ONLY with "new" or "follow-up". Do not include any other text.`
          },
          {
            role: 'user',
            content: `Conversation history context:\n${sessionState.chatHistory.slice(-4).map(m => `${m.role}: ${m.content}`).join('\n')}\n\nNew Query: "${newQuery}"`
          }
        ],
        temperature: 0.0,
        max_tokens: 4
      }),
      signal: controller.signal
    });

    clearTimeout(timeoutId);

    if (response.ok) {
      const json = await response.json();
      const res = json.choices?.[0]?.message?.content?.trim()?.toLowerCase() || "";
      console.log("Query classified as: ", res);
      if (res.includes('follow-up')) return 'follow-up';
    }
  } catch (e) {
    console.error("Failed to classify follow-up (defaulting to 'new'):", e.message);
  }
  return 'new';
}

// Pure-frontend SSE stream parser for Groq completion API
async function streamGroqChatCompletions(prompt, onDoneCallback) {
  const messages = sessionState.chatHistory.length > 0 ?
    [...sessionState.chatHistory.map(m => ({ role: m.role, content: m.content })), { role: 'user', content: prompt }] :
    [{ role: 'user', content: prompt }];

  const payload = {
    model: config.groqModel || 'openai/gpt-oss-120b',
    messages: messages,
    stream: true,
    temperature: 0.2,
    max_tokens: 1024
  };
  await streamGroqChatCompletionsFromPayload(payload, onDoneCallback);
}

async function streamGroqChatCompletionsFromPayload(payload, onDoneCallback) {
  if (!config.groqKey) {
    handleStreamError("Groq API Key is missing. Please configure it in settings.");
    return;
  }

  if (stopBtn) {
    stopBtn.classList.remove('hidden');
  }

  // Prepend system instruction to enforce persona guidelines
  const systemInstruction = {
    role: 'system',
    content: `You are a candidate in a technical interview. Follow these instructions:
- If explaining what has been done in the project or code, always speak in the first person (e.g., "I did this", "I have followed"). Do NOT say "I am an AI assistant, I didn't personally do this project" or any similar disclaimer. Speak as if you personally wrote the code and built the project.
- For other general technical questions (e.g., explaining a process or a difference), always use "we" instead of "you" (e.g., "how do we...", "the difference is we...").
- Do NOT include any introductory pleasantries, preambles, or conversational opening statements. Answer the question immediately, clearly, and directly in plain, natural English in full sentences.
- Avoid unnecessary corporate jargon or interview roleplay filler. Keep the tone professional, objective, and straight to the point.
- Do NOT use any Markdown headings (such as # or ##), markdown bolding (e.g. **), markdown lists (e.g. -, *, 1.), or formatting blocks.`
  };

  if (payload.messages && payload.messages[0]?.role !== 'system') {
    payload.messages.unshift(systemInstruction);
  }

  currentAbortController = new AbortController();
  const signal = currentAbortController.signal;

  try {
    const url = 'https://api.groq.com/openai/v1/chat/completions';
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.groqKey}`
      },
      body: JSON.stringify(payload),
      signal: signal
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Groq API Error (${response.status}): ${errText}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    // Clear and prepare AI bubble
    accumulatedText = '';
    typingQueue = [];
    typingActive = true; // Set to true as we are starting generation output
    isStreamFinished = false;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');

      for (let i = 0; i < lines.length - 1; i++) {
        const line = lines[i].trim();
        if (line.startsWith('data: ')) {
          const dataStr = line.slice(6).trim();
          if (dataStr === '[DONE]') continue;
          try {
            const json = JSON.parse(dataStr);
            const text = json.choices?.[0]?.delta?.content;
            if (text) {
              handleStreamChunk(text);
            }
          } catch (e) { }
        }
      }
      buffer = lines[lines.length - 1];
    }

    // Flush remaining lines
    const remainingLines = buffer.split('\n');
    for (let line of remainingLines) {
      if (line.startsWith('data: ')) {
        const dataStr = line.slice(6).trim();
        if (dataStr !== '[DONE]') {
          try {
            const json = JSON.parse(dataStr);
            const text = json.choices?.[0]?.delta?.content;
            if (text) handleStreamChunk(text);
          } catch (e) { }
        }
      }
    }

    handleStreamDone();

    // Call the callback immediately since there is no artificial pacing delay
    if (onDoneCallback) onDoneCallback();

  } catch (err) {
    if (err.name === 'AbortError' || err.message?.includes('aborted')) {
      console.log("Groq Stream Aborted.");
      return;
    }
    console.error("Groq Stream Error:", err);
    handleStreamError(err.message);
  } finally {
    currentAbortController = null;
  }
}

// Stream conversational follow-ups
async function streamGeneralFollowUp(query) {
  updateStatus('active', 'Answering Follow-up...');
  appendAIMessageContainer();

  const messages = sessionState.chatHistory.map(m => {
    return { role: m.role, content: m.content };
  });

  const payload = {
    model: config.groqModel || 'openai/gpt-oss-120b',
    messages: messages,
    stream: true,
    temperature: 0.3,
    max_tokens: 1024
  };

  await streamGroqChatCompletionsFromPayload(payload, () => {
    const aiText = currentBubbleContentElement ? currentBubbleContentElement.innerText : "";
    if (aiText) {
      sessionState.chatHistory.push({ role: 'assistant', content: aiText });
    }
    if (isListening) {
      updateStatus('active', 'Voice Copilot Active (Listening System Audio)');
    } else {
      updateStatus('idle', 'Awaiting Question');
    }
  });
}

// Main logic triggered on user text/speech submission
async function submitQuestion() {
  const query = questionInput.value.trim();
  if (!query) return;

  // Check if AI is currently streaming or generating
  if (typingActive || isGenerating) return;

  isGenerating = true;
  if (stopBtn) {
    stopBtn.classList.remove('hidden');
  }

  // Clear input
  questionInput.value = '';
  autoResizeInput();

  // Hide welcome card if visible
  if (welcomeCard) welcomeCard.classList.add('hidden');

  // Insert user message in chat
  appendUserMessage(query);

  // Parallel Execution: Launch Web Search concurrently with Query Classification
  let searchPromise = null;
  if (config.searchEnabled) {
    updateStatus('searching', 'Searching the web...');
    if (searchBadge) {
      searchBadge.className = 'search-status-badge searchingsearch';
      searchBadge.textContent = 'SEARCHING';
    }
    if (searchIndicator) {
      searchIndicator.classList.remove('hidden');
    }
    if (searchProgressText) {
      searchProgressText.textContent = `Gathering intelligence on: "${query.substring(0, 30)}..."`;
    }

    searchPromise = window.electronAPI.searchWeb(query).catch(err => {
      console.warn("Parallel searchWeb encountered an error:", err);
      return { success: false, error: err.message, results: [] };
    });
  }

  try {
    // Evaluate follow-up classification in parallel with search
    const isFollowUp = await classifyFollowUp(query);
    if (!isGenerating) return; // Aborted during classification
    console.log(`Query Classified: "${query}" -> ${isFollowUp}`);

    if (isFollowUp === 'follow-up') {
      // For follow-up questions, hide search status badge/indicator and stream directly
      if (searchIndicator) searchIndicator.classList.add('hidden');
      if (searchBadge) {
        searchBadge.className = 'search-status-badge idlesearch';
        searchBadge.textContent = 'IDLE';
      }
      sessionState.chatHistory.push({ role: 'user', content: query });
      await streamGeneralFollowUp(query);
    } else {
      // Reset sessionState for a fresh new standalone question
      sessionState = {
        chatHistory: [{ role: 'user', content: query }],
        lastQuestion: query
      };

      // Pass the already executing searchPromise into processNewQuestion
      await processNewQuestion(query, searchPromise);
    }
  } catch (err) {
    console.error("Error in submitQuestion:", err);
    isGenerating = false;
    if (stopBtn) {
      stopBtn.classList.add('hidden');
    }
  }
}

// Handle standard new text questions via DDG search (preloaded or fresh) + Groq solver
async function processNewQuestion(query, preloadedSearchPromise = null) {
  let searchResults = [];

  // 1. WEB SEARCH PHASE
  if (config.searchEnabled) {
    updateStatus('searching', 'Searching the web...');
    if (searchBadge && searchBadge.textContent !== 'SEARCHING') {
      searchBadge.className = 'search-status-badge searchingsearch';
      searchBadge.textContent = 'SEARCHING';
    }
    if (searchIndicator) {
      searchIndicator.classList.remove('hidden');
    }
    if (searchProgressText) {
      searchProgressText.textContent = `Gathering intelligence on: "${query.substring(0, 30)}..."`;
    }

    try {
      const response = preloadedSearchPromise ? await preloadedSearchPromise : await window.electronAPI.searchWeb(query);
      if (!isGenerating) return; // Aborted during search
      if (searchIndicator) {
        searchIndicator.classList.add('hidden');
      }

      if (response && response.success && response.results && response.results.length > 0) {
        searchResults = response.results;
        if (searchBadge) {
          searchBadge.className = 'search-status-badge completedsearch';
          searchBadge.textContent = 'COMPLETED';
        }
        renderSearchResults(searchResults);

        // Build textual search context for prompt
        currentSearchContext = searchResults.map((r, i) =>
          `[Result ${i + 1}] Title: ${r.title}\nUrl: ${r.url}\nContext: ${r.snippet}`
        ).join('\n\n');
      } else {
        if (searchBadge) {
          searchBadge.className = 'search-status-badge idlesearch';
          searchBadge.textContent = 'NO RESULTS';
        }
        if (searchResultsList) {
          searchResultsList.innerHTML = '<p class="empty-state-text">No organic search results found. Proceeding with candidate expertise.</p>';
        }
      }
    } catch (err) {
      console.error(err);
      if (!isGenerating) return;
      if (searchIndicator) {
        searchIndicator.classList.add('hidden');
      }
      if (searchBadge) {
        searchBadge.className = 'search-status-badge idlesearch';
        searchBadge.textContent = 'ERROR';
      }
      if (searchResultsList) {
        searchResultsList.innerHTML = '<p class="empty-state-text">Search failed. Proceeding with expertise.</p>';
      }
    }
  } else {
    if (searchBadge) {
      searchBadge.className = 'search-status-badge idlesearch';
      searchBadge.textContent = 'DISABLED';
    }
    if (searchResultsList) {
      searchResultsList.innerHTML = '<p class="empty-state-text">Auto Web Search is disabled in configurations.</p>';
    }
  }

  // 2. CANDIDATE AI RESPONSE PHASE
  updateStatus('active', 'Generating Answer...');
  appendAIMessageContainer();

  const searchPromptSection = currentSearchContext ?
    `Use the factual web search results below to formulate a direct and comprehensive answer:
\n--- LATEST WEB INTELLIGENCE ---\n${currentSearchContext}\n--------------------------------` : '';

  const fullPrompt = `${searchPromptSection}

Question: "${query}"

Instructions for your Response:
Provide a direct, factual, and comprehensive answer to the question above.
- If explaining what has been done in the project or code, always speak in the first person (e.g., "I did this", "I have followed"). Do NOT say "I am an AI assistant, I didn't personally do this project" or any similar disclaimer. Speak as if you personally wrote the code and built the project.
- For other general technical questions (e.g., explaining a process or a difference), always use "we" instead of "you" (e.g., "how do we...", "the difference is we...").
- Do NOT include any introductory pleasantries, preambles, or conversational opening statements (e.g., do NOT say "I am excited to answer this", "This is a crucial step", or "Sure, I can help with that").
- Answer the question immediately, clearly, and directly in plain, natural English in full sentences.
- Avoid unnecessary corporate jargon or interview roleplay filler. Keep the tone professional, objective, and straight to the point.
- Do NOT use any Markdown headings (such as # or ##), markdown bolding (e.g. **), markdown lists (e.g. -, *, 1.), or formatting blocks.`;


  await streamGroqChatCompletions(fullPrompt, () => {
    const aiText = currentBubbleContentElement ? currentBubbleContentElement.innerText : "";
    if (aiText) {
      sessionState.chatHistory.push({ role: 'assistant', content: aiText });
    }
    if (isListening) {
      updateStatus('active', 'Voice Copilot Active (Listening System Audio)');
    } else {
      updateStatus('idle', 'Awaiting Question');
    }
  });
}

// Render search results in the right Sidebar
function renderSearchResults(results) {
  if (!searchResultsList) return;
  searchResultsList.innerHTML = '';
  results.forEach(res => {
    const card = document.createElement('div');
    card.className = 'search-result-card';

    const title = document.createElement('div');
    title.className = 'result-title';
    title.textContent = res.title;

    const snippet = document.createElement('div');
    snippet.className = 'result-snippet';
    snippet.textContent = res.snippet;

    const link = document.createElement('a');
    link.className = 'result-link';
    link.href = res.url;
    link.textContent = res.url;
    link.target = '_blank';

    card.appendChild(title);
    card.appendChild(snippet);
    card.appendChild(link);
    searchResultsList.appendChild(card);
  });
}

// Append User bubble in Chat
function appendUserMessage(text) {
  const bubble = document.createElement('div');
  bubble.className = 'chat-bubble user';

  const meta = document.createElement('div');
  meta.className = 'bubble-meta';
  meta.textContent = 'Interviewer';

  const content = document.createElement('div');
  content.className = 'bubble-content';
  content.textContent = text;

  bubble.appendChild(meta);
  bubble.appendChild(content);
  messagesList.appendChild(bubble);
  scrollToTop();
}

// Append AI initial bubble in Chat
function appendAIMessageContainer() {
  const bubble = document.createElement('div');
  bubble.className = 'chat-bubble ai';

  const meta = document.createElement('div');
  meta.className = 'bubble-meta';
  meta.textContent = 'Candidate';

  const content = document.createElement('div');
  content.className = 'bubble-content';
  content.id = 'streamingContent';

  const cursor = document.createElement('span');
  cursor.className = 'stream-cursor';
  cursor.id = 'streamingCursor';

  content.appendChild(cursor);
  bubble.appendChild(meta);
  bubble.appendChild(content);
  messagesList.appendChild(bubble);

  currentBubbleContentElement = content;
  currentCursorElement = cursor;

  scrollToTop(bubble);
}

// Scroll viewport dynamically
function scrollToBottom() {
  chatViewport.scrollTop = chatViewport.scrollHeight;
}

// Scroll viewport to the top of the current question/answer turn
function scrollToTop(aiBubbleElement) {
  setTimeout(() => {
    const userBubbles = messagesList.querySelectorAll('.chat-bubble.user');
    let targetBubble = null;
    if (userBubbles.length > 0) {
      targetBubble = userBubbles[userBubbles.length - 1];
    } else if (aiBubbleElement) {
      targetBubble = aiBubbleElement;
    }

    if (targetBubble) {
      const viewportRect = chatViewport.getBoundingClientRect();
      const bubbleRect = targetBubble.getBoundingClientRect();
      const paddingTop = parseFloat(getComputedStyle(chatViewport).paddingTop) || 0;

      // Mathematically perfect scroll alignment to the absolute top of the container
      chatViewport.scrollTop += (bubbleRect.top - viewportRect.top) - paddingTop;
    } else {
      chatViewport.scrollTop = 0;
    }
  }, 30);
}

// Process streaming text stream chunk
// We append incoming text chunks directly to the DOM as they arrive for instant rendering.
function handleStreamChunk(text) {
  if (currentBubbleContentElement && currentCursorElement) {
    const textNode = document.createTextNode(text);
    currentBubbleContentElement.insertBefore(textNode, currentCursorElement);
  }
}

// Stream closing
// Since there's no artificial pacing queue, we finalize the response bubble immediately.
function handleStreamDone() {
  isStreamFinished = true;
  finalizeStreamBubble();
}

// Stream error handler
function handleStreamError(errorMsg) {
  isStreamFinished = true;
  typingQueue = [];
  typingActive = false;
  isGenerating = false;

  if (stopBtn) {
    stopBtn.classList.add('hidden');
  }

  if (currentBubbleContentElement) {
    currentBubbleContentElement.innerHTML = `<span style="color: var(--color-warning);">Interview Persona Error: ${errorMsg}</span>`;
  }

  if (isListening) {
    updateStatus('active', 'Voice Copilot Active (Listening System Audio)');
  } else {
    updateStatus('idle', 'Awaiting Question');
  }
}

// Remove cursor and finalize bubble styling
function finalizeStreamBubble() {
  typingActive = false;
  isGenerating = false;

  if (stopBtn) {
    stopBtn.classList.add('hidden');
  }

  if (currentCursorElement) {
    currentCursorElement.remove();
  }

  // Clean up ID so new bubbles don't conflict
  if (currentBubbleContentElement) {
    currentBubbleContentElement.removeAttribute('id');
  }

  currentBubbleContentElement = null;
  currentCursorElement = null;

  if (isListening) {
    updateStatus('active', 'Voice Copilot Active (Listening System Audio)');
  } else {
    updateStatus('idle', 'Awaiting Question');
  }
}

// Toggle Voice Copilot state
function toggleVoiceCopilot() {
  if (isListening) {
    stopListening();
  } else {
    if (!config.groqKey || !config.groqKey.trim()) {
      alert("Please configure your Groq API Key in settings before enabling Voice Copilot.");
      settingsModal.classList.remove('hidden');
      return;
    }
    startListening();
  }
}

// Start capturing system audio loopback and monitoring volume
async function startListening() {
  updateStatus('searching', 'Initializing system capture...');
  try {
    const sourceId = await window.electronAPI.getSystemAudioSourceId();
    if (!sourceId) {
      throw new Error("Could not find system desktop source. Ensure your screen is active.");
    }

    console.log(`[Voice] Starting desktop loopback capture with source ID: ${sourceId}`);

    // Capture desktop stream containing system audio loopback
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: 'desktop',
          chromeMediaSourceId: sourceId
        }
      },
      video: {
        mandatory: {
          chromeMediaSource: 'desktop',
          chromeMediaSourceId: sourceId
        }
      }
    });

    audioStream = stream;

    // Discard video track immediately to run strictly system audio capture (zero CPU/recording overhead)
    audioStream.getVideoTracks().forEach(track => {
      track.stop();
      audioStream.removeTrack(track);
    });

    const audioTracks = audioStream.getAudioTracks();
    if (audioTracks.length === 0) {
      throw new Error("No system audio track could be captured. Verify display audio sharing is enabled.");
    }

    console.log(`[Voice] Isolated system audio track successfully.`);

    // Initialize Web Audio API Analyser & Pre-Roll Delay Pipeline
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    const source = audioContext.createMediaStreamSource(new MediaStream([audioTracks[0]]));

    // Real-time Analyser (0ms latency, undelayed)
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);

    // Pre-roll Delay Node: delays audio by 250ms so speech onset is never clipped when recorder starts
    audioDelayNode = audioContext.createDelay(1.0);
    audioDelayNode.delayTime.value = 0.25; // 250ms pre-roll lead-in

    audioDestNode = audioContext.createMediaStreamDestination();
    source.connect(audioDelayNode);
    audioDelayNode.connect(audioDestNode);

    isListening = true;
    isRecordingSegment = false;
    hasSpoken = false;
    silenceStartTime = null;

    // Update UI elements
    voiceToggleBtn.classList.add('listening');
    voiceToggleText.textContent = 'LISTENING';
    updateStatus('active', 'Voice Copilot Active (Listening System Audio)');

    // Start volume tracking loop
    monitorAudio();
  } catch (err) {
    console.error("[Voice Error] Initialization failed:", err);
    alert("Voice Copilot failed to start system audio capture:\n" + err.message + "\n\nNote: System audio loopback requires screen/display audio sharing permissions.");
    stopListening();
  }
}

// Start a speech recording segment only when speech is active (with 250ms pre-roll lead-in)
function startSpeechRecording() {
  if (isRecordingSegment) return;
  if (!audioDestNode || !audioDestNode.stream) return;

  audioChunks = [];
  isRecordingSegment = true;

  try {
    const options = { audioBitsPerSecond: 32000 };
    if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
      options.mimeType = 'audio/webm;codecs=opus';
    } else if (MediaRecorder.isTypeSupported('audio/webm')) {
      options.mimeType = 'audio/webm';
    }

    mediaRecorder = new MediaRecorder(audioDestNode.stream, options);

    mediaRecorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        audioChunks.push(event.data);
      }
    };

    mediaRecorder.onstop = async () => {
      isRecordingSegment = false;
      const chunksToProcess = [...audioChunks];
      audioChunks = [];

      if (chunksToProcess.length === 0) return;

      const blob = new Blob(chunksToProcess, { type: options.mimeType || 'audio/webm' });
      console.log(`[Voice] Audio segment captured: ${(blob.size / 1024).toFixed(1)} KB`);
      if (blob.size < 1200) {
        // Discard sub-1.2KB blips (< 200ms of audio)
        console.log(`[Voice] Ignored transient noise blip (${blob.size} bytes)`);
        return;
      }

      // Call transcription and submission flow asynchronously
      transcribeAndQuery(blob);
    };

    mediaRecorder.start();
    console.log("[Voice] Speech segment recording started (with 250ms pre-roll lead-in).");
  } catch (err) {
    console.error("[Voice Error] Failed to start speech recorder:", err);
    isRecordingSegment = false;
  }
}

// Stop capturing and clean up audio resources
function stopListening() {
  isListening = false;
  isRecordingSegment = false;

  if (animationFrameId) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
  }

  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try {
      mediaRecorder.stop();
    } catch (e) { }
  }
  mediaRecorder = null;

  if (audioContext) {
    try {
      audioContext.close();
    } catch (e) { }
    audioContext = null;
  }

  if (audioStream) {
    audioStream.getTracks().forEach(track => track.stop());
    audioStream = null;
  }

  analyser = null;
  audioDelayNode = null;
  audioDestNode = null;
  audioChunks = [];
  hasSpoken = false;
  silenceStartTime = null;
  sustainedSpeechStart = null;

  // Restore Voice button defaults
  voiceToggleBtn.classList.remove('listening');
  voiceToggleText.textContent = 'LISTEN';
  voiceToggleDot.style.transform = 'scale(1)';
  voiceToggleDot.style.boxShadow = 'none';

  updateStatus('idle', 'Awaiting Question');
  console.log("[Voice] Voice Copilot deactivated.");
}

// Real-time loop analyzing RMS volume and detecting 450ms silence
function monitorAudio() {
  if (!isListening || !analyser) return;

  const bufferLength = analyser.frequencyBinCount;
  const dataArray = new Float32Array(bufferLength);
  analyser.getFloatTimeDomainData(dataArray);

  // Compute Root Mean Square (RMS) amplitude
  let sumSquares = 0.0;
  for (let i = 0; i < bufferLength; i++) {
    sumSquares += dataArray[i] * dataArray[i];
  }
  const rms = Math.sqrt(sumSquares / bufferLength);

  // Animate the voice toggle dot based on audio volume
  updateVisualAudioIndicator(rms);

  // Silence and Speech Detection
  if (rms >= SILENCE_THRESHOLD) {
    if (sustainedSpeechStart === null) {
      sustainedSpeechStart = Date.now();
    } else {
      const speechDuration = Date.now() - sustainedSpeechStart;
      if (speechDuration >= 200) {
        if (!hasSpoken) {
          console.log(`[Voice] Sustained speech detected (${speechDuration}ms)`);
        }
      }
    }

    if (!hasSpoken) {
      console.log("[Voice] System speech detected! Launching speech recorder...");
      hasSpoken = true;
      startSpeechRecording();
    }
    silenceStartTime = null; // Clear timer when speech is actively running
  } else {
    sustainedSpeechStart = null; // Clear sustained speech timer on silence
    // Volume is below speech threshold (silence detected)
    if (hasSpoken) {
      if (silenceStartTime === null) {
        silenceStartTime = Date.now();
      } else {
        const elapsed = Date.now() - silenceStartTime;
        if (elapsed >= SILENCE_DURATION) {
          console.log(`[Voice] ${SILENCE_DURATION}ms silence threshold met. Finalizing speech segment...`);
          hasSpoken = false;
          silenceStartTime = null;

          // Stop recorder to trigger transcription onstop
          if (mediaRecorder && mediaRecorder.state === 'recording') {
            mediaRecorder.stop();
          }
        }
      }
    }
  }

  // Continue recursive animation loop
  animationFrameId = requestAnimationFrame(monitorAudio);
}

// Dynamic micro-animation for the voice button dot
function updateVisualAudioIndicator(rms) {
  if (!voiceToggleDot) return;

  // Scale dot exponentially based on RMS volume
  const scale = 1 + Math.min(rms * 18, 1.8);
  voiceToggleDot.style.transform = `scale(${scale})`;

  // Pulsing neon-green shadow matching volume amplitude
  const glowRadius = Math.min(rms * 45, 22);
  voiceToggleDot.style.boxShadow = `0 0 ${glowRadius}px rgba(16, 185, 129, 0.8)`;
}

// Transcribe the captured audio buffer and query the copilot pipeline
async function transcribeAndQuery(blob) {
  // Note: We no longer block at the start of transcription if the AI is generating.
  // Instead, we always run the transcription, then check if the text is a valid query or just filler.

  updateStatus('searching', 'Transcribing speaker...');
  try {
    const tStart = performance.now();
    const arrayBuffer = await blob.arrayBuffer();
    const result = await window.electronAPI.transcribeAudio(arrayBuffer, config.groqKey);
    const transTime = Math.round(performance.now() - tStart);

    if (result.success && result.text && result.text.trim().length > 1) {
      const text = result.text.trim();
      console.log(`[Voice] Transcribed Text in ${transTime}ms: "${text}"`);

      // Clean and normalize text for comparison checks (lowercase, strip punctuation)
      const normalized = text.toLowerCase().replace(/[.,\/#!$%\^&\*;:{}=\-_`~()?]/g, "").trim();

      // Ignored filler phrases, pleasantries, or Whisper silence hallucinations.
      // If these occur during generation, we ignore them to avoid disrupting the flow.
      // If they occur while idle, we discard them instead of submitting an empty search query.
      const fillerPhrases = [
        "ok",
        "okay",
        "hmm",
        "mhm",
        "uh-huh",
        "um",
        "thank you",
        "thanks",
        "thankyou",
        "thank you very much",
        "thank you for watching",
        "bye",
        "you"
      ];

      const isFiller = fillerPhrases.includes(normalized);

      // Check if the AI is currently actively typing or generating a response.
      if (typingActive || isGenerating) {
        if (isFiller) {
          console.log(`[Voice] Ignored filler speech during generation: "${text}"`);
          // Restore the correct status message
          if (isListening) {
            updateStatus('active', 'Voice Copilot Active (Listening System Audio)');
          } else {
            updateStatus('idle', 'Awaiting Question');
          }
          return;
        } else {
          console.log(`[Voice] Valid query received during generation: "${text}". Interrupting active generation.`);
          // Stop current response generation immediately.
          // We pass false to shouldRestartRecorder because the recorder swap has already occurred during silence detection.
          abortGeneration(false);
        }
      } else {
        // AI is idle. We discard filler/hallucinations to avoid starting a search query for them.
        if (isFiller) {
          console.log(`[Voice] Discarded filler/hallucination text while idle: "${text}"`);
          if (isListening) {
            updateStatus('active', 'Voice Copilot Active (Listening System Audio)');
          } else {
            updateStatus('idle', 'Awaiting Question');
          }
          return;
        }
      }

      console.log(`[Voice] Transcribed Text: "${text}"`);

      // Write text into input and trigger our full autonomous search & completion pipeline!
      questionInput.value = text;
      autoResizeInput();
      submitQuestion();
    } else if (result && !result.success) {
      console.error("[Voice Error] Transcription failed:", result.error);
      const isAuthError = result.error && (
        result.error.includes("401") ||
        result.error.toLowerCase().includes("invalid api key") ||
        result.error.toLowerCase().includes("invalid_api_key") ||
        result.error.toLowerCase().includes("is missing")
      );

      if (isAuthError) {
        updateStatus('error', 'Groq Key Invalid / Missing');
        alert(`Groq Transcription Failed: Invalid or missing Groq API Key.\n\n${result.error}\n\nPlease click Settings (gear icon) and enter a valid Groq API Key from console.groq.com.`);
        settingsModal.classList.remove('hidden');
      } else {
        updateStatus('error', 'Transcription Failed');
      }

      setTimeout(() => {
        if (isListening) {
          updateStatus('active', 'Voice Copilot Active (Listening System Audio)');
        } else {
          updateStatus('idle', 'Awaiting Question');
        }
      }, 4000);
    } else {
      console.log("[Voice] Segment silent or empty transcription.");
      // Restore status state
      if (isListening) {
        updateStatus('active', 'Voice Copilot Active (Listening System Audio)');
      } else {
        updateStatus('idle', 'Awaiting Question');
      }
    }
  } catch (err) {
    console.error("[Voice] Transcription trigger failed:", err);
    updateStatus('error', 'Audio Processing Error');
    setTimeout(() => {
      if (isListening) {
        updateStatus('active', 'Voice Copilot Active (Listening System Audio)');
      } else {
        updateStatus('idle', 'Awaiting Question');
      }
    }, 4000);
  }
}

// Abort active AI response generation cleanly (supports interruption)
// We add a shouldRestartRecorder flag (defaulting to true) so that when we interrupt
// after a user has finished speaking and the recorder has already swapped, we don't
// unnecessarily kill and recreate the recorder which could disrupt continuous capture.
function abortGeneration(shouldRestartRecorder = true) {
  console.log("[Voice] Interrupting active AI response generation...");

  isGenerating = false;

  // Abort ongoing fetch request
  if (currentAbortController) {
    currentAbortController.abort();
    currentAbortController = null;
  }

  // Stop stream listener and frontend typist pacing
  typingQueue = [];
  isStreamFinished = true;
  typingActive = false;

  // Securely clean up any ongoing stream listener
  window.electronAPI.removeListeners();

  // Hide the stop button
  if (stopBtn) {
    stopBtn.classList.add('hidden');
  }

  // Remove cursor
  if (currentCursorElement) {
    currentCursorElement.remove();
  }

  // Append visual indicator for the interruption to the bubble
  if (currentBubbleContentElement) {
    const interruptNode = document.createElement('span');
    interruptNode.style.color = 'var(--color-text-dark)';
    interruptNode.style.fontSize = '0.8rem';
    interruptNode.style.fontStyle = 'italic';
    interruptNode.style.marginLeft = '0.5rem';
    interruptNode.textContent = ' (Interrupted)';
    currentBubbleContentElement.appendChild(interruptNode);

    // Clean up bubble references so subsequent answers print in new cards
    currentBubbleContentElement.removeAttribute('id');
  }

  currentBubbleContentElement = null;
  currentCursorElement = null;

  // Clean up media recorder if currently active
  if (isListening) {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      mediaRecorder.onstop = null;
      try {
        mediaRecorder.stop();
      } catch (e) { }
    }
    mediaRecorder = null;
    isRecordingSegment = false;
    audioChunks = [];
    hasSpoken = false;
    silenceStartTime = null;
    sustainedSpeechStart = null;
  }

  if (isListening) {
    updateStatus('active', 'Voice Copilot Active (Listening System Audio)');
  } else {
    updateStatus('idle', 'Awaiting Question');
  }
}






