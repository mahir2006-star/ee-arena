import React, { useState, useEffect } from 'react';
import { auth } from '../firebase';
import { signOut } from 'firebase/auth'; // 🟢 Removed sendEmailVerification import
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../ThemeContext';
import { isAdmin } from '../config';

export default function VerifyEmail() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const { toggleTheme, theme } = useTheme();
  
  // 🔒 SESSION GUARD
  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged((user) => {
      if (!user) {
        // Case 1: Not logged in at all
        navigate('/login');
      } else if (user.emailVerified) {
        // Case 2: Already verified -> Redirect to appropriate dashboard
        if (isAdmin(user.email)) navigate('/admin');
        else navigate('/student');
      }
      // Case 3: Logged in + Unverified -> Stay on this page
    });
    return () => unsubscribe();
  }, [navigate]);

  const handleSendLink = async () => {
    const user = auth.currentUser;
    if (!user) return;
    
    setLoading(true);
    setError('');
    setSent(false);

    try { 
      // 1. Get the user's ID token (Security)
      const token = await user.getIdToken();

      // 2. Call your custom API with op: 'RESEND_VERIFICATION'
      const response = await fetch('/api/register', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            op: 'RESEND_VERIFICATION' // <--- The new op code
        })
      });

      if (!response.ok) {
          const data = await response.json();
          throw new Error(data.error || 'Failed to send email');
      }

      setSent(true); 
    } catch (err: any) { 
      setError(err.message || 'Error sending email. Try again later.'); 
    } finally { 
      setLoading(false); 
    }
  };

  const handleCheck = async () => {
    const user = auth.currentUser;
    if (!user) return;
    setLoading(true);
    
    // Force refresh to get latest status
    await user.reload();
    
    if (auth.currentUser?.emailVerified) {
      // 🚀 VERIFICATION SUCCESS
      if (isAdmin(user.email)) navigate('/admin');
      else navigate('/student');
    } else {
      setError('Verification incomplete. Please check your inbox.');
    }
    setLoading(false);
  };

  return (
    <div className="min-h-screen relative flex items-center justify-center p-6 bg-gray-50 dark:bg-slate-950 transition-colors duration-500 overflow-hidden font-sans">
      
      {/* Background & Theme Toggle */}
      <div className="absolute inset-0 opacity-10 dark:opacity-20 pointer-events-none" style={{ backgroundImage: 'radial-gradient(circle at 2px 2px, gray 1px, transparent 0)', backgroundSize: '40px 40px' }}></div>
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-cyan-500/10 rounded-full blur-3xl pointer-events-none"></div>
      <button onClick={toggleTheme} className="absolute top-8 right-8 text-2xl z-20 hover:rotate-12 transition-transform">{theme === 'dark' ? '☀️' : '🌙'}</button>

      <div className="relative w-full max-w-lg">
        <div className="absolute -top-1 left-10 right-10 h-2 bg-gradient-to-r from-orange-500 via-yellow-500 to-orange-500 rounded-t-full blur-sm opacity-75 animate-pulse"></div>

        <div className="bg-white dark:bg-slate-900 rounded-3xl p-10 shadow-2xl border border-gray-100 dark:border-slate-800 text-center relative overflow-hidden">
          
          <div className="inline-block px-3 py-1 rounded-full bg-orange-100 dark:bg-orange-500/10 text-orange-600 dark:text-orange-400 text-[10px] font-bold uppercase tracking-widest mb-8 border border-orange-200 dark:border-orange-500/20">⚠ Security Checkpoint</div>

          <div className="relative w-24 h-24 mx-auto mb-8">
            <div className="absolute inset-0 bg-blue-500/20 rounded-full animate-ping"></div>
            <div className="relative bg-gradient-to-tr from-blue-600 to-cyan-500 w-24 h-24 rounded-full flex items-center justify-center text-4xl shadow-xl text-white">✉️</div>
          </div>

          <h1 className="text-3xl font-black text-slate-900 dark:text-white mb-3">Verify Identity</h1>
          <p className="text-slate-500 dark:text-slate-400 text-sm leading-relaxed mb-8">
            A secure link has been transmitted to:<br/>
            <span className="font-mono text-base text-cyan-600 dark:text-cyan-400 font-bold">{auth.currentUser?.email}</span>
          </p>

          <div className="space-y-3 mb-8 min-h-[60px]">
            {error && <div className="animate-shake bg-red-50 dark:bg-red-500/10 text-red-500 text-xs font-bold p-3 rounded-xl border border-red-100 dark:border-red-500/20">{error}</div>}
            {sent && <div className="animate-fade-in bg-green-50 dark:bg-green-500/10 text-green-500 text-xs font-bold p-3 rounded-xl border border-green-100 dark:border-green-500/20">Link re-transmitted successfully.</div>}
          </div>

          <div className="grid gap-4">
            <button onClick={handleCheck} disabled={loading} className="w-full py-4 bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold rounded-xl hover:scale-[1.02] transition-transform shadow-lg">{loading ? 'Scanning Database...' : 'I Have Verified My Email'}</button>

            <div className="grid grid-cols-2 gap-4">
              <button onClick={handleSendLink} disabled={loading} className="py-3 bg-gray-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold rounded-xl hover:bg-gray-200 dark:hover:bg-slate-700 transition text-sm">
                {loading ? 'Sending...' : 'Resend Link'}
              </button>
              <button onClick={() => signOut(auth).then(() => navigate('/login'))} className="py-3 border border-gray-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 font-bold rounded-xl hover:text-red-500 hover:border-red-200 transition text-sm">Logout</button>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
}