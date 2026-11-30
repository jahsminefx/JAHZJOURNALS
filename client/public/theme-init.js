(() => {
  try {
    const savedTheme = localStorage.getItem("jahzjournals-theme");
    const oldSettings = localStorage.getItem("user_settings");
    let theme = savedTheme;
    if (!theme && oldSettings) {
      theme = JSON.parse(oldSettings)?.appearance?.theme;
    }
    theme = theme || "system";
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    if (theme === "dark" || (theme === "system" && prefersDark)) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.add("light");
    }
  } catch (_) {
    if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.add("light");
    }
  }
})();
