const cheerio = require('cheerio');

async function testSearch(query) {
  try {
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    console.log("Fetching url:", url);
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      }
    });

    console.log("Status:", response.status);
    if (!response.ok) {
      throw new Error(`DuckDuckGo status: ${response.status}`);
    }

    const html = await response.text();
    const $ = cheerio.load(html);
    const results = [];

    $('.result').each((i, el) => {
      if (i >= 5) return;
      const titleEl = $(el).find('.result__title a');
      const snippetEl = $(el).find('.result__snippet');
      
      const title = titleEl.text().trim();
      const url = titleEl.attr('href');
      const snippet = snippetEl.text().trim();

      if (title && url) {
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

    console.log(`Found ${results.length} results:`);
    results.forEach((r, i) => {
      console.log(`[${i+1}] ${r.title}\n    URL: ${r.url}\n    Snippet: ${r.snippet}\n`);
    });

  } catch (err) {
    console.error("Search Test Failed:", err);
  }
}

testSearch("latest tech news");
