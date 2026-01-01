import React from 'react';
import { Link } from 'react-router-dom';
import { useTheme } from '../ThemeContext';

export default function Home() {
  const { theme, toggleTheme } = useTheme();

  return (
    <div className="min-h-screen font-sans transition-colors duration-500 bg-white dark:bg-slate-900 selection:bg-cyan-500 selection:text-white">
      
      {/* Navbar */}
      <nav className="fixed w-full z-50 bg-white/70 dark:bg-slate-900/70 backdrop-blur-xl border-b border-gray-200 dark:border-slate-800 transition-colors duration-500">
        <div className="max-w-7xl mx-auto px-6 py-4 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-gradient-to-tr from-cyan-500 to-blue-600 rounded-xl flex items-center justify-center font-black text-xl text-white shadow-lg shadow-blue-500/30">
              Q
            </div>
            <span className="text-xl font-bold tracking-wider text-slate-800 dark:text-white">EE<span className="text-cyan-600 dark:text-cyan-400">ARENA</span></span>
          </div>
          
          <div className="flex items-center gap-4">
             <button onClick={toggleTheme} className="p-2 rounded-full hover:bg-gray-100 dark:hover:bg-slate-800 transition">
              {theme === 'dark' ? '☀️' : '🌙'}
            </button>
            <Link to="/login" className="px-6 py-2.5 text-sm font-bold bg-slate-900 dark:bg-white text-white dark:text-slate-900 rounded-full hover:scale-105 transition-all shadow-lg hover:shadow-xl">
              Login
            </Link>
          </div>
        </div>
      </nav>

      {/* Hero Section */}
      <main className="relative pt-32 pb-20 px-6 overflow-hidden">
        
        {/* Background Image with Overlay */}
        <div className="absolute inset-0 z-0">
          <img 
            src="https://images.unsplash.com/photo-1550751827-4bd374c3f58b?q=80&w=2070&auto=format&fit=crop" 
            alt="Cyberpunk Circuit" 
            className="w-full h-full object-cover opacity-5 dark:opacity-20"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-white/90 via-white/50 to-white dark:from-slate-900/90 dark:via-slate-900/50 dark:to-slate-900"></div>
        </div>

        <div className="max-w-6xl mx-auto relative z-10 text-center">
          <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 text-xs font-bold tracking-widest uppercase mb-8 animate-fade-in-up">
            <span className="w-2 h-2 rounded-full bg-cyan-500 animate-pulse"></span>
            System Online • EE210
          </span>
          
          <h1 className="text-5xl md:text-8xl font-black mb-8 tracking-tight leading-[1.1] text-slate-900 dark:text-white">
            The Circuit <br />
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-600 to-cyan-500 dark:from-cyan-400 dark:to-blue-600">
              Is Your Playground.
            </span>
          </h1>
          
          <p className="text-slate-600 dark:text-slate-400 text-lg md:text-2xl max-w-2xl mx-auto mb-12 leading-relaxed">
            Compete in live microelectronics quizzes. Analyze waveforms. Dominate the leaderboard. 
          </p>
          
          <div className="flex flex-col sm:flex-row justify-center gap-6">
            <Link to="/login" className="group relative px-8 py-4 bg-blue-600 text-white rounded-2xl font-bold text-lg overflow-hidden shadow-2xl shadow-blue-500/40 hover:shadow-blue-500/60 transition-all hover:-translate-y-1">
              <div className="absolute inset-0 w-full h-full bg-gradient-to-r from-transparent via-white/20 to-transparent -translate-x-full group-hover:translate-x-full transition-transform duration-700"></div>
              <span>Enter Arena</span>
            </Link>
          </div>
        </div>

        {/* Floating Cards Graphic */}
        <div className="mt-20 max-w-5xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-8 px-4">
            {/* Feature 1 */}
            <div className="bg-white/50 dark:bg-slate-800/50 backdrop-blur-md p-8 rounded-3xl border border-gray-100 dark:border-slate-700 shadow-xl hover:shadow-2xl transition-all hover:-translate-y-2">
              <div className="w-12 h-12 bg-blue-100 dark:bg-blue-900/30 rounded-2xl flex items-center justify-center text-2xl mb-4">⚡</div>
              <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-2">Real-time Battles</h3>
              <p className="text-slate-500 dark:text-slate-400">Sync with the professor's clock. Every second counts towards your final score.</p>
            </div>
            {/* Feature 2 */}
            <div className="bg-white/50 dark:bg-slate-800/50 backdrop-blur-md p-8 rounded-3xl border border-gray-100 dark:border-slate-700 shadow-xl hover:shadow-2xl transition-all hover:-translate-y-2 md:-mt-8">
              <div className="w-12 h-12 bg-cyan-100 dark:bg-cyan-900/30 rounded-2xl flex items-center justify-center text-2xl mb-4">📈</div>
              <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-2">Live Analytics</h3>
              <p className="text-slate-500 dark:text-slate-400">Instant feedback on MOSFET biasing and frequency response calculations.</p>
            </div>
            {/* Feature 3 */}
            <div className="bg-white/50 dark:bg-slate-800/50 backdrop-blur-md p-8 rounded-3xl border border-gray-100 dark:border-slate-700 shadow-xl hover:shadow-2xl transition-all hover:-translate-y-2">
              <div className="w-12 h-12 bg-purple-100 dark:bg-purple-900/30 rounded-2xl flex items-center justify-center text-2xl mb-4">🏆</div>
              <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-2">Batch Leaderboard</h3>
              <p className="text-slate-500 dark:text-slate-400">See where you stand among the EE batch. Fight for the top spot.</p>
            </div>
        </div>

      </main>
    </div>
  );
}