// Runs in the page before parsing, including while external scripts are held.
export function observeHeadlines() {
  window.headlines = [];
  new MutationObserver(() => {
    const heading = document.querySelector('[role="status"] h1')?.innerText;
    if (heading && heading !== window.headlines.at(-1)) window.headlines.push(heading);
  }).observe(document, { subtree: true, childList: true, characterData: true });
}
