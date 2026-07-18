/**
 * custom_retrieval.js
 * 
 * This script overrides the global processNewQuestion function to implement a parallel local
 * semantic search and DuckDuckGo search query workflow.
 * 
 * By launching both searches in parallel:
 * - We minimize latency if the local lookup fails and we need to fall back to the web search.
 * - If the local search succeeds (verified by the NVIDIA LLM), we immediately output the
 *   pre-written response verbatim, bypassing the Groq LLM solver completely.
 */

(function() {
  // We override the global processNewQuestion function declared in index.js.
  // Since index.js runs in the global scope of a standard script, this function is mutable.
  window.processNewQuestion = async function(query) {
    let searchResults = [];

    // 1. Kick off local retrieval and web search in parallel.
    // This prevents sequential bottlenecking; if local search fails, web search has already run.
    const localRetrievalPromise = (async () => {
      try {
        console.log(`[Retrieval] Initiating local knowledge base lookup for: "${query}"`);
        // Query the custom IPC handler retrieve-local we exposed in preload.js
        const result = await window.electronAPI.retrieveLocal(query, config);
        return result;
      } catch (err) {
        console.error('[Retrieval Error] Local lookup failed:', err);
        return { matched: false };
      }
    })();

    const webSearchPromise = (async () => {
      // If web search is disabled in configuration settings, skip immediately.
      if (!config.searchEnabled) {
        return { success: false, disabled: true };
      }

      // Re-use the existing UI states from index.js to indicate search progress.
      updateStatus('searching', 'Searching the web & local base...');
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

      try {
        const response = await window.electronAPI.searchWeb(query);
        return response;
      } catch (err) {
        console.error('[Web Search Error] Web lookup failed:', err);
        return { success: false, error: err.message };
      }
    })();

    // Wait for both asynchronous operations to complete in parallel.
    const [localResult, webResponse] = await Promise.all([
      localRetrievalPromise,
      webSearchPromise
    ]);

    // Check if the user clicked the manual stop button or started speaking a new question while searching.
    if (!isGenerating) {
      console.log('[Parallel Search] Generation was aborted during search. Exiting.');
      return;
    }

    // 2. Evaluate if we found a local match in data.md.
    if (localResult && localResult.matched && localResult.content) {
      console.log(`[Retrieval Match] Local match confirmed! Header: "${localResult.header}"`);

      // Hide the searching visual indicator since we have our answer.
      if (searchIndicator) {
        searchIndicator.classList.add('hidden');
      }

      // Stream the full cached local content immediately.
      // This satisfies the user requirement to stream the full content as fast as possible.
      updateStatus('active', 'Streaming Answer...');
      appendAIMessageContainer();

      // Reset stream control state variables before pushing content to the bubble.
      accumulatedText = '';
      typingQueue = [];
      typingActive = true;
      isStreamFinished = false;

      // Push the entire content directly to the UI streaming handler in a single chunk.
      // Calling handleStreamChunk outputs the text instantly, and handleStreamDone finalize the bubble state.
      handleStreamChunk(localResult.content);
      handleStreamDone();

      // Push the answer into local chat history so follow-up classifiers can read it.
      sessionState.chatHistory.push({ role: 'assistant', content: localResult.content });

    } else {
      // 3. Fallback: No local match was found. Proceed with standard DuckDuckGo + Groq LLM completion.
      console.log('[Retrieval Miss] No local matches. Falling back to DuckDuckGo search.');

      if (searchIndicator) {
        searchIndicator.classList.add('hidden');
      }

      if (webResponse && webResponse.success && webResponse.results && webResponse.results.length > 0) {
        searchResults = webResponse.results;
        if (searchBadge) {
          searchBadge.className = 'search-status-badge completedsearch';
          searchBadge.textContent = 'COMPLETED';
        }
        renderSearchResults(searchResults);

        // Build textual search context from results to feed into LLM prompt
        currentSearchContext = searchResults.map((r, i) =>
          `[Result ${i + 1}] Title: ${r.title}\nUrl: ${r.url}\nContext: ${r.snippet}`
        ).join('\n\n');
      } else {
        // Handle search disabled or search failing cases gracefully
        if (searchBadge) {
          searchBadge.className = 'search-status-badge idlesearch';
          searchBadge.textContent = webResponse && webResponse.disabled ? 'DISABLED' : 'NO RESULTS';
        }
        if (searchResultsList) {
          searchResultsList.innerHTML = `<p class="empty-state-text">${webResponse && webResponse.disabled ? 'Auto Web Search is disabled.' : 'No organic search results found.'} Proceeding with candidate expertise.</p>`;
        }
        currentSearchContext = '';
      }

      // Trigger Groq AI completion to synthesize an answer from the web search results.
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
- Do NOT include any introductory pleasantries, preambles, or conversational opening statements.
- Answer the question immediately, clearly, and directly in plain, natural English in full sentences.
- Avoid unnecessary corporate jargon or interview roleplay filler. Keep the tone professional, objective, and straight to the point.
- Do NOT use any Markdown headings (such as # or ##), markdown bolding (e.g. **), markdown lists (e.g. -, *, 1.), or formatting blocks.`;

      // Call the existing streaming routine from index.js.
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
  };
})();
