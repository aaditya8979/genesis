try {
  var saved = localStorage.getItem("color-scheme");
  document.querySelector('meta[name="color-scheme"]').content =
    saved === "light" || saved === "dark" ? saved : "dark";
} catch (e) {}

