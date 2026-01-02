import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { auth } from '../firebase';
import { signOut } from 'firebase/auth';
import { useTheme } from '../ThemeContext';
import { isAdmin } from '../config';
import LeaderboardOverlay from '../LeaderBoardOverlay';

interface Quiz {
  id: string;
  title: string;
  topic: string;
  questionsCount?: number;
  questions?: number;
  duration: number;
  expiryDate: any; 
  status: string;         
}

export default function StudentDashboard() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  
  const [user, setUser] = useState(auth.currentUser);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [userSubmissions, setUserSubmissions] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  
  // Stats from Backend Sync
  const [streak, setStreak] = useState({ current: 0, max: 0 }); 
  const [totalScore, setTotalScore] = useState(0);
  const [rank, setRank] = useState<number | string>("...");

  const [showLeaderboard, setShowLeaderboard] = useState(false);

  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged((u) => {
      if (!u) {
        navigate('/login');
      } else if (!u.emailVerified) {
        navigate('/verify-email');
      } else if (isAdmin(u.email)) {
        navigate('/admin');
      } else {
        setUser(u);
        // Pass the user object to fetchData so we can get the token
        fetchData(u);
      }
    });
    return () => unsubscribe();
  }, [navigate]);

  const fetchData = async (currentUser: any) => {
    try {
      if (!currentUser) return;

      // 🔒 SECURITY FIX: Get Token
      const token = await currentUser.getIdToken();

      const res = await fetch('/api/get-student-dashboard', {
          method: 'POST',
          headers: { 
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}` // <--- Header Added
          },
          body: JSON.stringify({ userId: currentUser.uid })
      });
      const data = await res.json();

      if (!res.ok) throw new Error(data.error);

      // 1. Update stats from the server's pre-computed "users" collection
      if (data.userStats) {
        setTotalScore(data.userStats.totalXP || 0);
        setStreak({ 
          current: data.userStats.currentStreak || 0, 
          max: data.userStats.maxStreak || 0 
        });
        setRank(data.rank || "N/A");
      }

      // 2. Map submissions for the quiz cards
      const subsMap: Record<string, number> = {};
      data.submissions?.forEach((sub: any) => {
        subsMap[sub.quizId] = sub.score || 0;
      });

      // 3. Process quiz statuses based on submissions
      const loadedQuizzes = data.quizzes.map((q: Quiz) => {
        const isSubmitted = subsMap.hasOwnProperty(q.id);
        let finalStatus = q.status; 
        if (isSubmitted) {
          finalStatus = q.status === 'EXPIRED' ? 'EXPIRED' : 'COMPLETED';
        }
        return { ...q, status: finalStatus };
      });

      setUserSubmissions(subsMap);
      setQuizzes(loadedQuizzes);

    } catch (err) {
      console.error("Dashboard Fetch Error:", err);
    } finally {
      setLoading(false);
    }
  };

  const formatDate = (ts: any) => {
    if (!ts) return "No Deadline";
    const date = ts._seconds ? new Date(ts._seconds * 1000) : new Date(ts);
    return date.toLocaleString('en-US', {
      month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true
    });
  };

  if (loading) return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900 flex items-center justify-center">
      <div className="flex flex-col items-center gap-4">
         <div className="w-12 h-12 border-4 border-purple-500 border-t-transparent rounded-full animate-spin"></div>
         <p className="text-purple-500 font-bold animate-pulse">Establishing Uplink...</p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen transition-colors duration-500 bg-gray-50 dark:bg-slate-950 font-sans text-slate-800 dark:text-slate-200">
      {/* Header */}
      <header className="sticky top-0 z-30 backdrop-blur-xl bg-white/70 dark:bg-slate-900/70 border-b border-gray-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-6 py-4 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="w-3 h-3 bg-emerald-500 rounded-full animate-pulse shadow-[0_0_10px_#10b981]"></div>
            <span className="font-bold tracking-widest uppercase text-sm md:text-base">Mission Control</span>
          </div>
          <div className="flex items-center gap-4">
             <button 
               onClick={() => setShowLeaderboard(true)}
               className="hidden md:flex items-center gap-2 bg-amber-500/10 text-amber-600 dark:text-amber-400 px-4 py-2 rounded-lg text-xs font-bold hover:bg-amber-500 hover:text-white transition-all border border-amber-500/20"
             >
               🏆 LEADERBOARD
             </button>
             <button onClick={toggleTheme} className="p-2 rounded-full hover:bg-gray-200 dark:hover:bg-slate-800 transition">{theme === 'dark' ? '☀️' : '🌙'}</button>
            <div className="hidden sm:flex flex-col text-right">
              <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase">Cadet </span>
              <span className="text-xs font-mono">{user?.email?.split('@')[0]}</span>
            </div>
            <button onClick={() => signOut(auth)} className="bg-red-500/10 text-red-500 px-4 py-2 rounded-lg text-xs font-bold hover:bg-red-500 hover:text-white transition border border-red-500/20">ABORT</button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 py-10">
        {/* Profile and Stats Section */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-12">
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-gray-100 dark:border-slate-800 shadow-xl flex items-center gap-6 relative overflow-hidden group">
            <div className="absolute top-0 right-0 w-32 h-32 bg-purple-500/10 rounded-full blur-2xl -mr-10 -mt-10"></div>
            <div className="z-10">
               <h2 className="text-xl font-black tracking-tight text-slate-800 dark:text-white">Cadet {user?.uid ? user.uid.substring(0, 12) : 'Loading...'}</h2>
               <p className="text-xs text-slate-500 font-mono uppercase truncate max-w-[150px]">{user?.email}</p>
               <span className="inline-flex mt-2 items-center gap-1 px-3 py-1 bg-purple-100 dark:bg-purple-900/30 text-purple-600 dark:text-purple-400 text-[10px] font-bold rounded-full uppercase">Level {Math.floor(totalScore / 100) + 1}</span>
            </div>
          </div>
          
          {/* Stat Cards */}
          <div className="md:col-span-2 grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
               { l: 'Missions', v: Object.keys(userSubmissions).length, c: 'text-blue-500', icon: '🚀' },
               { l: 'Total XP', v: totalScore, c: 'text-purple-500', icon: '⚡' },
               { l: 'Streak', v: (<div className="flex flex-col items-center leading-none"><span>{streak.current} 🔥</span><span className="text-[10px] text-slate-400 font-medium mt-1">Best: {streak.max}</span></div>), c: 'text-orange-500', icon: '🔥' }, 
               { l: 'Global Rank', v: `#${rank}`, c: 'text-amber-500', icon: '🏆' } 
            ].map((s, i) => (
               <div key={i} className="bg-white dark:bg-slate-900 rounded-3xl p-4 border border-gray-100 dark:border-slate-800 shadow-lg flex flex-col justify-center items-center hover:-translate-y-1 transition-transform duration-300">
                 <span className="text-2xl mb-1">{s.icon}</span>
                 <p className="text-[10px] uppercase font-bold text-slate-400 tracking-wider mb-1 text-center">{s.l}</p>
                 <div className={`text-xl font-black ${s.c}`}>{s.v}</div>
               </div>
            ))}
          </div>
        </div>

        {/* Assignments Section */}
        <div className="flex items-center gap-3 mb-8">
            <div className="h-8 w-1.5 bg-gradient-to-b from-blue-500 to-purple-600 rounded-full"></div>
            <h2 className="text-2xl font-bold tracking-tight">Assigned Objectives</h2>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
           {quizzes.length === 0 ? (
             <div className="col-span-full py-20 flex flex-col items-center justify-center text-center bg-white dark:bg-slate-900 rounded-3xl border border-dashed border-slate-300 dark:border-slate-700 opacity-60">
               <span className="text-4xl mb-4">💤</span>
               <p className="text-lg font-bold">No active missions detected.</p>
               <p className="text-sm text-slate-500">Check back later for new assignments.</p>
             </div>
           ) : (
             quizzes.map(q => {
               const score = userSubmissions[q.id]; 
               const hasScore = score !== undefined;

               return (
                 <div key={q.id} className="bg-white dark:bg-slate-900 rounded-3xl p-1 border border-gray-100 dark:border-slate-800 shadow-xl hover:shadow-2xl transition-all duration-300 flex flex-col h-full group relative overflow-hidden">
                   <div className={`h-1.5 rounded-t-2xl w-full ${q.status === 'LIVE' ? 'bg-gradient-to-r from-blue-500 to-purple-500' : q.status === 'COMPLETED' ? 'bg-gradient-to-r from-emerald-400 to-emerald-600' : 'bg-slate-300 dark:bg-slate-700'}`}></div>
                   <div className="p-6 flex flex-col flex-grow relative z-10">
                       <div className="flex justify-between items-start mb-4">
                          <span className="text-[10px] font-black tracking-widest text-slate-400 uppercase bg-slate-100 dark:bg-slate-800 px-2 py-1 rounded">{q.topic}</span>
                          {q.status === 'LIVE' && (<span className="flex h-2 w-2 relative"><span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span><span className="relative inline-flex rounded-full h-2 w-2 bg-red-500"></span></span>)}
                          {q.status === 'COMPLETED' && <span className="text-lg">✅</span>}
                          {q.status === 'EXPIRED' && <span className="text-lg opacity-50">🔒</span>}
                       </div>
                       <h3 className="text-lg font-bold mb-3 group-hover:text-purple-600 dark:group-hover:text-purple-400 transition-colors line-clamp-2 leading-tight">{q.title}</h3>
                       <div className="text-xs text-slate-500 dark:text-slate-400 mb-6 flex flex-wrap gap-x-4 gap-y-2 font-mono border-t border-b border-gray-50 dark:border-slate-800 py-3">
                          <span className="flex items-center gap-1"><span>❓</span> {q.questionsCount || q.questions || 0} Qs</span>
                          <span className="flex items-center gap-1"><span>⏱</span> {q.duration || 15} Min</span>
                          {hasScore && q.status === 'EXPIRED' ? (
                            <span className="flex items-center gap-1 font-bold text-purple-500"><span>🏆</span> Score: {score}</span>
                          ) : hasScore ? (
                            <span className="flex items-center gap-1 font-bold text-amber-500 text-[10px] uppercase"><span>⏳</span> Score Hidden</span>
                          ) : null}
                       </div>
                       <div className="mt-auto">
                         {q.status === 'LIVE' && (
                           <div className="space-y-2">
                             <div className="text-[10px] text-red-500 font-bold text-center">Expires: {formatDate(q.expiryDate)}</div>
                             <button onClick={() => navigate(`/quiz/${q.id}`)} className="w-full py-3 bg-slate-900 dark:bg-white text-white dark:text-slate-900 rounded-xl font-bold text-sm hover:scale-[1.02] active:scale-95 transition shadow-lg flex items-center justify-center gap-2"><span>🚀</span> Initiate Mission</button>
                           </div>
                         )}
                         {q.status === 'COMPLETED' && (
                           <button onClick={() => navigate(`/quiz/${q.id}`)} className="w-full py-3 bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 dark:text-emerald-400 rounded-xl font-bold text-sm border border-emerald-100 dark:border-emerald-800/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/30 transition">Review Intel (Pending)</button>
                         )}
                         {q.status === 'EXPIRED' && (
                           <button onClick={() => navigate(`/quiz/${q.id}`)} className="w-full py-3 bg-gray-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 rounded-xl font-bold text-sm hover:bg-gray-200 dark:hover:bg-slate-700 transition flex items-center justify-center gap-2"><span>📂</span> View Declassified Files</button>
                         )}
                       </div>
                   </div>
                 </div>
               );
             })
           )}
        </div>
      </main>

      <LeaderboardOverlay 
        isOpen={showLeaderboard} 
        onClose={() => setShowLeaderboard(false)} 
      />
    </div>
  );
}