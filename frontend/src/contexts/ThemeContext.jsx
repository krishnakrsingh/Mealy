import React, { createContext, useContext, useEffect, useState } from "react";

const ThemeContext = createContext();

const STORAGE_KEY = "theme";
const DARK_MEDIA = "(prefers-color-scheme: dark)";

/** The OS-level preference. */
function systemTheme() {
  if (typeof window === "undefined" || !window.matchMedia) return "light";
  return window.matchMedia(DARK_MEDIA).matches ? "dark" : "light";
}

/**
 * The initial theme: the stored choice wins, otherwise the OS preference
 * applies. Legacy stored values ("black") migrate to "dark" on read.
 */
function initialTheme() {
  let stored = null;
  try {
    stored = localStorage.getItem(STORAGE_KEY);
  } catch (error) {
    /* storage unavailable */
    stored = null;
  }
  if (stored === "black") return "dark";
  if (stored === "light" || stored === "dark") return stored;
  return systemTheme();
}

/** Apply the theme to the document root. */
function applyTheme(theme) {
  const root = document.documentElement;
  root.classList.remove("light", "dark", "black");
  root.classList.add(theme === "dark" ? "dark" : "light");
  root.setAttribute("data-theme", theme);
}

export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(initialTheme);

  useEffect(() => {
    applyTheme(theme);
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch (error) {
      /* storage unavailable */
    }
  }, [theme]);

  /* Follow the OS preference until the user picks a theme explicitly. */
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;
    const media = window.matchMedia(DARK_MEDIA);
    const getSystemTheme = () => (media.matches ? "dark" : "light");
    const onChange = () => {
      let stored = null;
      try {
        stored = localStorage.getItem(STORAGE_KEY);
      } catch (error) {
        stored = null;
      }
      if (stored === "dark" || stored === "light") return; // explicit choice wins
      setTheme(getSystemTheme());
    };
    if (media.addEventListener) media.addEventListener("change", onChange);
    else media.addListener(onChange);
    return () => {
      if (media.removeEventListener) media.removeEventListener("change", onChange);
      else media.removeListener(onChange);
    };
  }, []);

  const toggleTheme = () => setTheme((prev) => (prev === "light" ? "dark" : "light"));

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
