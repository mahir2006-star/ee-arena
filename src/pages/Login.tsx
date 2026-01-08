import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { auth } from '../firebase';
import { signInWithEmailAndPassword, sendEmailVerification } from 'firebase/auth';
import { useTheme } from '../ThemeContext';
import { isAdmin } from '../config'; // <--- Import logic

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isRegistering, setIsRegistering] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const [checkingAuth, setCheckingAuth] = useState(true);
  const { theme, toggleTheme } = useTheme();

  // 1. Session Check
  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged((user) => {
      if (user) {
        if (!user.emailVerified) {
          navigate('/verify-email');
        } else if (isAdmin(user.email)) {
          // 🚀 ADMIN DETECTED -> Go to Console
          navigate('/admin');
        } else {
          // 🎓 STUDENT DETECTED -> Go to Dashboard
          navigate('/student');
        }
      } else {
        setCheckingAuth(false);
      }
    });
    return () => unsubscribe();
  }, [navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (isRegistering) {
        // Register Logic
        const response = await fetch('/api/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Registration failed');
        
        const userCredential = await signInWithEmailAndPassword(auth, email, password);
        await sendEmailVerification(userCredential.user);
        navigate('/verify-email');
      } else {
        // Login Logic
        const userCredential = await signInWithEmailAndPassword(auth, email, password);
        const user = userCredential.user;

        // ROUTING LOGIC
        if (!user.emailVerified) {
           navigate('/verify-email');
        } else if (isAdmin(user.email)) {
           navigate('/admin');
        } else {
           navigate('/student');
        }
      }
    } catch (err: any) {
      if (err.code === 'auth/invalid-credential') setError('Invalid email or password.');
      else setError(err.message || 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  if (checkingAuth) return <div className="min-h-screen bg-slate-900 flex items-center justify-center text-cyan-500 font-bold animate-pulse">Initializing Security...</div>;

  return (
    <div className="min-h-screen flex transition-colors duration-500 bg-white dark:bg-slate-900">
      
      {/* LEFT SIDE: Image */}
      <div className="hidden lg:flex w-1/2 relative bg-slate-900 items-center justify-center overflow-hidden">
        <img 
          src="https://images.unsplash.com/photo-1518770660439-4636190af475?q=80&w=2070&auto=format&fit=crop" 
          alt="Chipset" 
          className="absolute inset-0 w-full h-full object-cover opacity-60"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-slate-900/80 to-slate-900/20"></div>
        <div className="relative z-10 p-12 text-white">
          <h2 className="text-5xl font-black mb-6">EE-ARENA</h2>
          <p className="text-xl text-slate-300 max-w-md">"The science of today is the technology of tomorrow."</p>
          <div className="mt-8 flex gap-2">
            <div className="w-12 h-1 bg-cyan-500 rounded-full"></div>
            <div className="w-4 h-1 bg-blue-500 rounded-full"></div>
          </div>
        </div>
      </div>

      {/* RIGHT SIDE: Form */}
      <div className="w-full lg:w-1/2 flex flex-col items-center justify-center p-8 relative">
        <button onClick={toggleTheme} className="absolute top-8 right-8 text-2xl hover:rotate-12 transition">
            {theme === 'dark' ? '☀️' : '🌙'}
        </button>

        <div className="w-full max-w-md">
          <div className="mb-10 text-center lg:text-left">
            <h1 className="text-4xl font-black text-slate-900 dark:text-white mb-2">
              {isRegistering ? 'Initialize ID' : 'Access Terminal'}
            </h1>
            <p className="text-slate-500 dark:text-slate-400">
              Welcome back, Engineer. Please authenticate.
            </p>
          </div>

          {error && (
            <div className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 text-red-600 dark:bg-red-500/10 dark:border-red-500/20 dark:text-red-400 text-sm font-semibold flex items-center gap-2">
              ⚠️ {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-6">
            <div>
              <label className="block text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2">IITK Email</label>
              <input
                type="email"
                required
                placeholder="user@iitk.ac.in"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-xl px-5 py-4 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-cyan-500 transition-all"
              />
            </div>

            <div>
              <div className="flex justify-between items-center mb-2">
                <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Password</label>
                {!isRegistering && (
                  <Link to="/forgot-password" className="text-xs text-cyan-600 dark:text-cyan-400 hover:underline font-bold">Forgot?</Link>
                )}
              </div>
              <input
                type="password"
                required
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-xl px-5 py-4 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-cyan-500 transition-all"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className={`w-full py-4 rounded-xl font-bold text-lg shadow-xl shadow-blue-500/20 transition-all transform hover:scale-[1.02] ${
                loading 
                  ? 'bg-slate-200 dark:bg-slate-700 text-slate-400 cursor-not-allowed'
                  : 'bg-gradient-to-r from-blue-600 to-cyan-500 text-white hover:from-blue-500 hover:to-cyan-400'
              }`}
            >
              {loading ? 'Processing...' : (isRegistering ? 'Register System ID' : 'Login')}
            </button>
          </form>

          <p className="mt-8 text-center text-slate-500 dark:text-slate-400 text-sm">
            {isRegistering ? 'Already possess credentials?' : 'New to the department?'}
            <button
              onClick={() => { setIsRegistering(!isRegistering); setError(''); }}
              className="ml-2 text-cyan-600 dark:text-cyan-400 font-bold hover:underline"
            >
              {isRegistering ? 'Login' : 'Create Account'}
            </button>
          </p>
          {/* 🟢 NEW: Contact Support Footer */}
          <div className="mt-12 pt-6 border-t border-gray-100 dark:border-slate-800 text-center">
            <p className="text-[10px] text-slate-400 uppercase tracking-widest font-bold mb-1">Technical Support</p>
            <a href="mailto:aswaaiitp23@iitk.ac.in" className="text-xs font-mono text-slate-500 dark:text-slate-400 hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors">
              aswaaiitp23@iitk.ac.in
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}