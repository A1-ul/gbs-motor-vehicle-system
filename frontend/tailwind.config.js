/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        gbs: {
          950: '#120508',
          900: '#1D090E',
          800: '#2E0F17',
          700: '#491722',
          maroon: '#6B0D18',
          maroonDeep: '#4B0710',
          crimson: '#8B1422',
          gold: '#D49A2A',
          goldLight: '#F3CB6E',
          ivory: '#FDF9F2',
          cream: '#F8EFE1',
          accent: '#D49A2A',
          amber: '#D98A1A',
          emerald: '#15803D'
        }
      }
    }
  },
  plugins: []
};
