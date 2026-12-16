/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        gbs: {
          950: '#040814',
          900: '#0a1226',
          800: '#13203d',
          700: '#1e335c',
          accent: '#0ea5e9',
          amber: '#f59e0b',
          emerald: '#10b981',
          crimson: '#ef4444'
        }
      }
    }
  },
  plugins: []
};
