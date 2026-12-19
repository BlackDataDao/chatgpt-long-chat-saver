(async () => {
 const start = document.getElementById('start'), status = document.getElementById('status');
 try {
   const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
   const u = new URL(tab.url || '');
   if (!['chatgpt.com','chat.openai.com'].includes(u.hostname) || !/\/c\/[-\w]+(?:\/|$)/.test(u.pathname)) throw Error('Open a saved ChatGPT conversation first.');
   status.textContent = tab.title || 'Chat detected'; start.disabled = false;
   start.addEventListener('click', async () => {
      try { await chrome.tabs.create({url:chrome.runtime.getURL('archive.html')+'?tab='+tab.id+'&source='+encodeURIComponent(u.origin+u.pathname)}); window.close(); }
      catch(e){status.textContent='Could not open the workspace: '+e.message;}
   });
 } catch(e) {status.textContent=e.message || 'Open a specific conversation.';}
})();
