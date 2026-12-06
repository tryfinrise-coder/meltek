// Set the theme before first paint so there is no flash. A file, not inline: the site's security policy bars inline scripts.
try {
  var saved = localStorage.getItem('meltek-theme');
  if (saved) document.documentElement.dataset.theme = saved;
} catch (e) {}
