/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode : "class",
  theme: {
    extend: {
      colors: {
        'mealy-green-light' : 'var(--mealy-green-light)',
        'mealy-green' : 'var(--mealy-green)',
        'mealy-green-10' : 'var(--mealy-green-10)',
        'mealy-border-green' : 'var(--mealy-border-green)',
        'mealy-text' : 'var(--mealy-text)',
        'mealy-gray' : 'var(--mealy-gray)',
        'mealy-ring' : 'var(--mealy-ring)',
        'mealy-bg-gray' : 'var(--mealy-bg-gray)',
        'mealy-card-bg' : 'var(--mealy-card-bg)',
        'mealy-button-hover' : 'var(--mealy-button-hover)',
        'mealy-green-button-hover' : 'var(--mealy-green-button-hover)',
        'mealy-red' : 'var(--mealy-red)',
        'mealy-bg-red' : 'var(--mealy-bg-red)',
        'mealy-red-hover' : 'var(--mealy-red-hover)',
        'mealy-yellow' : 'var(--mealy-yellow)',
        'mealy-bg-primary' : 'var(--mealy-bg-primary)',
        'mealy-yellow-hover' : 'var(--mealy-yellow-hover)',
        'mealy-checkbox' : 'var(--mealy-checkbox)',

        'background': 'var(--background)',
        'foreground': 'var(--foreground)',


        // 'mealy-green-light': "#ECF1EB",
        'mealy-green': "var(--mealy-green)",
        'mealy-green-dark': "#243922",
        'mealy-border-green-light': "#DCE7DB",
        'mealy-superadmin-widget-bg': "#BEDC74",
        'mealy-superadmin-text-green': "#387F39",
        'mealy-superadmin-text-black': "#444444",

        // 'mealy-text-light-mode' : "#FFFFFF",
        // 'mealy-text-dark-mode' : "#F0F0F0",
        
        
        // dark theme colors
        'mealy-green-dark-mode' : "#255F38",
        'mealy-border-dark-mode' : '#333333',
        'mealy-text-dark-mode' : '#F0F0F0',
        'mealy-bg-seconday-dark-mode' : '#232323',
        'mealy-gray-dark-mode' : '#121212',
        'mealy-bg-card-dark-mode' : '#121212',
        'mealy-card-border-dark-mode' : '#222222',
        'mealy-card-iconbg' : '#252525',
        'mealy-bg-hover-dark-mode' : '#353535',
        'mealy-bg-button-dark-mode' : '#33632E',
        'mealy-placeholder-outline-dark-mode' : '#636161',
        
        //light theme colors
        'mealy-border-light-mode' : '#DCE7DB',
        'mealy-text-light-mode' : '#BDBDBD',


      }
    },
  },
  plugins: [require("daisyui"), require('tailwind-scrollbar'),],
  daisyui: {
    themes: ["light", "black"],
    darkTheme: "black",
  }
}
