import React, { useState, useEffect } from 'react'; // <--- Added useEffect
import { Link, useNavigate } from 'react-router-dom'; // <--- Added useNavigate
import { auth } from '../firebase';
import { sendPasswordResetEmail } from 'firebase/auth';
import { useTheme } from '../ThemeContext';
import { isAdmin } from '../config'; // <--- Import Admin Check

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate(); // <--- Hook

  // 🔒 SESSION GUARD: If already logged in, go to Dashboard
  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged((user) => {
      if (user) {
        // If user is here, they don't need to reset password via email
        if (isAdmin(user.email)) navigate('/admin');
        else navigate('/student');
      }
    });
    return () => unsubscribe();
  }, [navigate]);

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(''); setError(''); setLoading(true);
    
    if (!email.endsWith('@iitk.ac.in')) { 
      setError('Access Denied: IITK domain required.'); 
      setLoading(false); 
      return; 
    }

    try {
      await sendPasswordResetEmail(auth, email);
      setMessage('Recovery protocol initiated. Check your inbox.');
    } catch (err: any) {
      if (err.code === 'auth/user-not-found') setError('Identity not found in database.');
      else setError('Transmission failed. Retry.');
    } finally { 
      setLoading(false); 
    }
  };

  return (
    <div className="min-h-screen relative flex items-center justify-center overflow-hidden transition-colors duration-500 bg-gray-50 dark:bg-slate-950 font-sans">
      
      {/* Background & Theme Toggle (Same as before) */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[800px] h-[800px] bg-blue-500/20 rounded-full blur-[120px] opacity-50 animate-pulse"></div>
        <div className="absolute bottom-0 right-0 w-[600px] h-[600px] bg-cyan-500/10 rounded-full blur-[100px] opacity-30"></div>
      </div>
      <button onClick={toggleTheme} className="absolute top-8 right-8 text-2xl z-20 hover:scale-110 transition-transform">
        {theme === 'dark' ? '☀️' : '🌙'}
      </button>

      {/* Main Card */}
      <div className="relative z-10 w-full max-w-md p-1">
        <div className="absolute inset-0 bg-gradient-to-r from-cyan-500 to-blue-600 rounded-3xl blur opacity-20 dark:opacity-40"></div>
        <div className="relative bg-white/80 dark:bg-slate-900/80 backdrop-blur-2xl rounded-3xl p-8 border border-white/20 dark:border-slate-700 shadow-2xl">
          
          <div className="text-center mb-8">
            <div className="w-16 h-16 mx-auto bg-gradient-to-br from-blue-500 to-cyan-500 rounded-2xl flex items-center justify-center text-3xl text-white shadow-lg mb-4">🔐</div>
            <h2 className="text-3xl font-black text-slate-900 dark:text-white tracking-tight">System Recovery</h2>
            <p className="text-slate-500 dark:text-slate-400 text-sm mt-2">Enter your credentials to reset access codes.</p>
          </div>

          {error && (
            <div className="mb-6 p-4 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-100 dark:border-red-500/20 flex items-center gap-3">
              <div className="w-2 h-2 rounded-full bg-red-500 animate-pulse"></div>
              <p className="text-xs font-bold text-red-600 dark:text-red-400 uppercase tracking-wide">{error}</p>
            </div>
          )}
          
          {message && (
            <div className="mb-6 p-4 rounded-xl bg-green-50 dark:bg-green-500/10 border border-green-100 dark:border-green-500/20 flex items-center gap-3">
              <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse"></div>
              <p className="text-xs font-bold text-green-600 dark:text-green-400 uppercase tracking-wide">{message}</p>
            </div>
          )}

          <form onSubmit={handleReset} className="space-y-6">
            <div className="group">
              <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2 ml-1">IITK Identity</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-xl px-5 py-4 text-slate-900 dark:text-white placeholder-slate-400 focus:ring-2 focus:ring-cyan-500 focus:border-transparent outline-none transition-all font-mono"
                placeholder="username@iitk.ac.in"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-4 bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-500 hover:to-cyan-500 text-white font-bold rounded-xl shadow-lg shadow-cyan-500/20 transition-all transform hover:scale-[1.02] active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? 'Transmitting Signal...' : 'Send Recovery Link'}
            </button>
          </form>

          <div className="mt-8 text-center">
            <Link to="/login" className="inline-flex items-center gap-2 text-xs font-bold text-slate-400 hover:text-cyan-500 transition-colors uppercase tracking-wider">
              <span>←</span> Return to Login
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}