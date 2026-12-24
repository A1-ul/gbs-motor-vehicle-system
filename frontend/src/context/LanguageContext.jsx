import React, { createContext, useContext, useEffect, useState } from 'react';
import { apiRequest } from '../services/api';

export const SYSTEM_LANGUAGES = [
  { code: 'en', name: 'English', nativeName: 'English', dir: 'ltr' },
  { code: 'tw', name: 'Twi (Akan)', nativeName: 'Twi', dir: 'ltr' },
  { code: 'fr', name: 'French', nativeName: 'Français', dir: 'ltr' },
  { code: 'es', name: 'Spanish', nativeName: 'Español', dir: 'ltr' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', dir: 'rtl' },
  { code: 'zh', name: 'Chinese', nativeName: '中文', dir: 'ltr' }
];

const UI_STRINGS = {
  en: {
    onlineUsers: 'Online Users',
    translator: 'Translator',
    guide: 'Guide',
    aiVoice: 'AI Voice',
    signOut: 'Sign Out',
    exitDemo: 'Exit Demo',
    attendanceTab: 'Attendance & Clock-In'
  },
  tw: {
    onlineUsers: 'Wɔn a Wɔwɔ Intanɛt So',
    translator: 'Nkyerɛaseɛ',
    guide: 'Akwankyerɛ',
    aiVoice: 'AI Nne',
    signOut: 'Firi Mu',
    exitDemo: 'Firi Sɔhwɛ Mu',
    attendanceTab: 'Adwuma Mmere & Clock-In'
  },
  fr: {
    onlineUsers: 'Utilisateurs En Ligne',
    translator: 'Traducteur',
    guide: 'Guide',
    aiVoice: 'Voix IA',
    signOut: 'Déconnexion',
    exitDemo: 'Quitter Démo',
    attendanceTab: 'Présence & Pointage'
  },
  es: {
    onlineUsers: 'Usuarios En Línea',
    translator: 'Traductor',
    guide: 'Guía',
    aiVoice: 'Voz IA',
    signOut: 'Cerrar Sesión',
    exitDemo: 'Salir Demo',
    attendanceTab: 'Asistencia y Registro'
  },
  ar: {
    onlineUsers: 'المتصلون الآن',
    translator: 'المترجم',
    guide: 'الدليل',
    aiVoice: 'المساعد الصوتي',
    signOut: 'تسجيل الخروج',
    exitDemo: 'إنهاء التجربة',
    attendanceTab: 'الحضور والانصراف'
  },
  zh: {
    onlineUsers: '在线用户',
    translator: '翻译器',
    guide: '指南',
    aiVoice: 'AI语音',
    signOut: '退出登录',
    exitDemo: '退出演示',
    attendanceTab: '考勤打卡'
  }
};

const LanguageContext = createContext({
  language: 'en',
  languages: SYSTEM_LANGUAGES,
  setLanguage: () => {},
  t: (_key, fallback) => fallback || ''
});

export function LanguageProvider({ children }) {
  const [language, setLanguageState] = useState(() => {
    try {
      return localStorage.getItem('gbs_ui_language') || 'en';
    } catch {
      return 'en';
    }
  });

  useEffect(() => {
    const meta = SYSTEM_LANGUAGES.find((l) => l.code === language) || SYSTEM_LANGUAGES[0];
    document.documentElement.lang = meta.code;
    document.documentElement.dir = meta.dir;
    try {
      localStorage.setItem('gbs_ui_language', meta.code);
    } catch {
      // ignore storage errors
    }
  }, [language]);

  const setLanguage = (nextCode) => {
    const clean = SYSTEM_LANGUAGES.some((l) => l.code === nextCode) ? nextCode : 'en';
    setLanguageState(clean);
    const token = sessionStorage.getItem('gbs_access_token');
    if (token) {
      apiRequest('/translator/preference', {
        method: 'PUT',
        body: { languageCode: clean }
      }).catch(() => {});
    }
  };

  const t = (key, fallback = '') => {
    const pack = UI_STRINGS[language] || UI_STRINGS.en;
    return pack[key] || UI_STRINGS.en[key] || fallback || key;
  };

  return (
    <LanguageContext.Provider value={{ language, languages: SYSTEM_LANGUAGES, setLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  return useContext(LanguageContext);
}
