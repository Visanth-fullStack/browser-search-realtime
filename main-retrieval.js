const { ipcMain } = require('electron');
const fs = require('fs').promises;
const path = require('path');

/**
 * Calculates the cosine similarity between two numeric vectors.
 * Since high-dimensional embeddings represent semantic concepts, the cosine of the angle
 * between them is a standard, robust metric for how related they are.
 * We normalize vectors because the NVIDIA embedding model does not guarantee unit length.
 * 
 * Formula: A . B / (||A|| * ||B||)
 * 
 * @param {Array<number>} vecA - Vector A
 * @param {Array<number>} vecB - Vector B
 * @returns {number} Cosine similarity score between -1.0 and 1.0
 */
function cosineSimilarity(vecA, vecB) {
  let dotProduct = 0.0;
  let normA = 0.0;
  let normB = 0.0;

  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }

  // Handle edge cases where vectors are zero to prevent division by zero errors.
  if (normA === 0 || normB === 0) {
    return 0;
  }

  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Parses data.md at runtime to extract the entire content under a given H2 header.
 * This guarantees we retrieve live content from the source file directly.
 * 
 * @param {string} headerText - The clean header text (without the '## ' prefix)
 * @returns {Promise<string|null>} The full markdown section content, or null if not found
 */
async function getTopicContentFromMarkdown(headerText) {
  try {
    // Locate data.md relative to the root directory where main.js is running.
    const inputPath = path.join(__dirname, 'data.md');
    const data = await fs.readFile(inputPath, 'utf8');
    const lines = data.split('\n');
    
    let sectionLines = [];
    let found = false;
    
    for (const line of lines) {
      // Check if the current line starts with '## ' (new topic header)
      if (line.startsWith('## ')) {
        const cleanHeader = line.substring(3).trim();
        // If we find the target header, start collecting lines.
        if (cleanHeader === headerText) {
          found = true;
          sectionLines.push(line);
        } else if (found) {
          // If we were already collecting lines and hit another '##' header,
          // it means we have reached the boundary of the topic, so we stop.
          break;
        }
      } else if (found) {
        // Collect all lines belonging to the topic section.
        sectionLines.push(line);
      }
    }
    
    // Return the accumulated content formatted as a clean string, or null if the header was never found.
    return found ? sectionLines.join('\n').trim() : null;
  } catch (error) {
    console.error('[Retrieval Error] Failed to read or parse data.md:', error);
    return null;
  }
}

// IPC Handler to query the local database
ipcMain.handle('retrieve-local', async (event, { query, config }) => {
  const { nimKey, nimModel } = config;
  
  // Early check: if the API key isn't provided, local search cannot contact NVIDIA APIs.
  if (!nimKey) {
    console.warn('[Retrieval Warning] NVIDIA NIM API Key is missing. Skipping local search.');
    return { matched: false };
  }

  try {
    // Locate the vectors index relative to the main process directory.
    const vectorsPath = path.join(__dirname, 'vectors.json');
    
    // Load the pre-indexed database from disk.
    let database;
    try {
      const dbContent = await fs.readFile(vectorsPath, 'utf8');
      database = JSON.parse(dbContent);
    } catch (e) {
      console.error('[Retrieval Error] vectors.json not found or invalid. Make sure question-embed.js was run.', e);
      return { matched: false };
    }

    if (!Array.isArray(database) || database.length === 0) {
      console.warn('[Retrieval Warning] Local vector database is empty.');
      return { matched: false };
    }

    // 1. Generate query embedding from NVIDIA embedding NIM endpoint.
    // Specifying 'input_type' as 'query' configures the model to optimize the output vector for searching.
    const embedResponse = await fetch("https://integrate.api.nvidia.com/v1/embeddings", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${nimKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        input: [query],
        model: "nvidia/llama-nemotron-embed-1b-v2", // Hardcoded target embedding model used in indexing
        input_type: "query",
        encoding_format: "float"
      })
    });

    if (!embedResponse.ok) {
      const errorMsg = await embedResponse.text();
      throw new Error(`NVIDIA Embedding API error: ${embedResponse.status} - ${errorMsg}`);
    }

    const embedResult = await embedResponse.json();
    const queryVector = embedResult.data[0].embedding;

    // 2. Compute similarity against all stored topic headers.
    const searchResults = database.map(item => {
      const similarity = cosineSimilarity(queryVector, item.vector);
      return {
        header: item.header,
        similarity: similarity
      };
    });

    // Sort descending to obtain candidates with the highest semantic overlap.
    searchResults.sort((a, b) => b.similarity - a.similarity);
    
    // Limit to the top 3 candidate matches to optimize prompt sizes for routing.
    const candidates = searchResults.slice(0, 3);
    const candidatesList = candidates.map((c, i) => `${i + 1}. ${c.header}`).join("\n");

    // 3. Prepare verification request to the routing LLM.
    // Specifying deterministic constraints forces the model to either output the exact match or 'NONE'.
    const systemInstruction = 
      "You are a highly precise search router. Your task is to analyze the user's query and select the single topic header from the provided list of candidates that perfectly matches the user's intent.\n\n" +
      "Rules:\n" +
      "1. If one of the candidates is a perfect match (meaning the topic covers, relates directly to, or contains the answer to the user's query), respond ONLY with the exact text of that topic header. Do not prefix with list numbers or wrap in quotes.\n" +
      "2. If none of the candidates are a perfect match, respond ONLY with the word 'NONE'.\n" +
      "3. Do NOT provide any other text, reasoning, punctuation, or formatting in the response. Only write the exact topic header or 'NONE'.";

    const userMessage = 
      `User Query: "${query}"\n\n` +
      `Candidate Topics:\n` +
      `${candidatesList}`;

    const chatResponse = await fetch("https://integrate.api.nvidia.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${nimKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: nimModel || 'meta/llama-3.1-8b-instruct',
        messages: [
          { role: "system", content: systemInstruction },
          { role: "user", content: userMessage }
        ],
        temperature: 0.0, // Force deterministic output
        max_tokens: 100
      })
    });

    if (!chatResponse.ok) {
      const errorMsg = await chatResponse.text();
      throw new Error(`LLM verification endpoint error: ${chatResponse.status} - ${errorMsg}`);
    }

    const chatResult = await chatResponse.json();
    const verificationDecision = chatResult.choices[0].message.content.trim();
    const cleanDecision = verificationDecision.replace(/^["']|["']$/g, "").trim();

    // Verify if the routing LLM output matches any of our candidate list entries.
    const matchedCandidate = candidates.find(c => c.header.toLowerCase() === cleanDecision.toLowerCase());

    if (matchedCandidate) {
      // Fetch the actual text contents from data.md corresponding to this header.
      const fullContent = await getTopicContentFromMarkdown(matchedCandidate.header);
      if (fullContent) {
        console.log(`[Retrieval Match] Query matched local topic: "${matchedCandidate.header}"`);
        return {
          matched: true,
          header: matchedCandidate.header,
          content: fullContent,
          similarity: matchedCandidate.similarity
        };
      }
    }

    console.log('[Retrieval Miss] Query did not match any local topics.');
    return { matched: false };

  } catch (error) {
    console.error('[Retrieval Error] Executing local retrieval failed:', error);
    return { matched: false, error: error.message };
  }
});
