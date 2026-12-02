// Public GET requests only: never authenticate, write accounts, send OTPs or reset data.
const base = 'https://inzeli-api-6heq.onrender.com/api';
async function check(path) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(base + path, {signal: AbortSignal.timeout(15000)});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await response.json();
      console.log(`PASS GET ${path}`);
      return;
    } catch (error) {
      // Log only status/name, never response bodies or player information.
      if (attempt === 3) throw new Error(`GET ${path}: ${error.name}`);
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
  }
}
(async () => {
  await check('/');
  await check('/app-settings');
  const now = new Date(Date.now() + 3 * 60 * 60 * 1000);
  const previous = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const month = previous.getUTCFullYear() * 100 + previous.getUTCMonth() + 1;
  await check('/leaderboard/monthly?seasonYm=' + month + '&gameId=' + encodeURIComponent('كوت'));
})().catch(error => { console.error(error.message); process.exitCode = 1; });
