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

interface UserStats {
  totalPoints: number;
  currentStreak: number;
  maxStreak: number;
  streakShields: number;
  archivedStreak: number; 
  lastLogDate?: string;   
}

export default function StudentDashboard() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  
  const [user, setUser] = useState(auth.currentUser);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  // 🟢 CHANGED: Store status as well to distinguish IN_PROGRESS vs COMPLETED
  const [userSubmissions, setUserSubmissions] = useState<Record<string, { score: number, status: string }>>({});
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false); 
  
  const [stats, setStats] = useState<UserStats>({ 
    totalPoints: 0, 
    currentStreak: 0, 
    maxStreak: 0, 
    streakShields: 0,
    archivedStreak: 0 
  });
  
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
        fetchData(u);
      }
    });
    return () => unsubscribe();
  }, [navigate]);

  const fetchData = async (currentUser: any) => {
    try {
      if (!currentUser) return;

      const token = await currentUser.getIdToken();

      const res = await fetch('/api/get-student-dashboard', {
          method: 'POST',
          headers: { 
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}` 
          },
          body: JSON.stringify({ userId: currentUser.uid })
      });
      const data = await res.json();

      if (!res.ok) throw new Error(data.error);

      if (data.userStats) {
        setStats({
            totalPoints: data.userStats.totalPoints || 0,
            currentStreak: data.userStats.currentStreak || 0,
            maxStreak: data.userStats.maxStreak || 0,
            streakShields: data.userStats.streakShields || 0,
            archivedStreak: data.userStats.archivedStreak || 0, 
            lastLogDate: data.userStats.lastActiveDate || null   
        });
        setRank(data.rank || "N/A");
      }

      // 🟢 FIX 1: Map Score AND Status
      const subsMap: Record<string, { score: number, status: string }> = {};
      data.submissions?.forEach((sub: any) => {
        subsMap[sub.quizId] = { score: sub.score || 0, status: sub.status };
      });

      // 🟢 FIX 2: Correct Status Logic
      const loadedQuizzes = data.quizzes.map((q: Quiz) => {
        const subData = subsMap[q.id];
        let finalStatus = q.status; 
        
        if (subData) {
            if (subData.status === 'COMPLETED') {
                finalStatus = q.status === 'EXPIRED' ? 'EXPIRED' : 'COMPLETED';
            } else if (subData.status === 'IN_PROGRESS' && q.status === 'LIVE') {
                finalStatus = 'RESUME'; // Active attempt
            } else if (subData.status === 'IN_PROGRESS' && q.status === 'EXPIRED') {
                finalStatus = 'EXPIRED'; // Ran out of time
            }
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

  const checkRestoreEligibility = () => {
    if (!stats.lastLogDate) return false;
    const today = new Date();
    const lastActive = new Date(stats.lastLogDate);
    today.setHours(0, 0, 0, 0);
    lastActive.setHours(0, 0, 0, 0);
    const diffTime = Math.abs(today.getTime() - lastActive.getTime());
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)); 
    return diffDays === 2 && stats.archivedStreak > 0;
  };

  const canRestore = checkRestoreEligibility();

  const handleUseShield = async () => {
    if (!user) return;
    if (!canRestore) return; 

    if (stats.streakShields <= 0) {
        alert("⛔ You have no shields left!");
        return;
    }

    const confirm = window.confirm(
        `🛡️ RESTORE STREAK?\n\nYou missed yesterday! Use 1 Shield to restore your streak to ${stats.archivedStreak} days?`
    );
    if (!confirm) return;

    setActionLoading(true);

    try {
        const token = await user.getIdToken();
        const res = await fetch('/api/use-shield', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ userId: user.uid })
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error);

        setStats(prev => ({
            ...prev,
            streakShields: prev.streakShields - 1,
            currentStreak: prev.archivedStreak, 
            archivedStreak: 0 
        }));

        alert("✅ Streak Restored! Now complete a mission to continue.");

    } catch (error: any) {
        alert("❌ Failed: " + error.message);
    } finally {
        setActionLoading(false);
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
      
      {/* --- HEADER --- */}
      <header className="sticky top-0 z-30 backdrop-blur-xl bg-white/70 dark:bg-slate-900/70 border-b border-gray-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-6 py-4 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="w-3 h-3 bg-emerald-500 rounded-full animate-pulse shadow-[0_0_10px_#10b981]"></div>
            <span className="font-bold tracking-widest uppercase text-sm md:text-base">Mission Control</span>
          </div>
          <div className="flex items-center gap-4">
             {/* Small Shield Counter for Context */}
             <div className="hidden md:flex items-center gap-1 bg-blue-50 dark:bg-blue-900/20 px-3 py-1 rounded-full text-xs font-bold text-blue-600 dark:text-blue-400 border border-blue-100 dark:border-blue-800/50">
                <span>🛡️</span>
                <span>{stats.streakShields}</span>
             </div>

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
        
        {/* --- STATS & STREAK HERO SECTION --- */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-12">
          
          {/* 1. Profile Card (Stays same) */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-gray-100 dark:border-slate-800 shadow-xl flex items-center gap-6 relative overflow-hidden group">
            <div className="absolute top-0 right-0 w-32 h-32 bg-purple-500/10 rounded-full blur-2xl -mr-10 -mt-10"></div>
            <div className="z-10">
               <h2 className="text-xl font-black tracking-tight text-slate-800 dark:text-white">Cadet {user?.uid ? user.uid.substring(0, 12) : 'Loading...'}</h2>
               <p className="text-xs text-slate-500 font-mono uppercase truncate max-w-[150px]">{user?.email}</p>
               <span className="inline-flex mt-2 items-center gap-1 px-3 py-1 bg-purple-100 dark:bg-purple-900/30 text-purple-600 dark:text-purple-400 text-[10px] font-bold rounded-full uppercase">Level {Math.floor(stats.totalPoints / 100) + 1}</span>
            </div>
          </div>
          
          {/* 2. THE NEW HERO STREAK SECTION (Spans 2 cols) */}
          <div className="lg:col-span-2 flex flex-col gap-4">
            
            {/* 🔥 BIG STREAK HERO CARD */}
            <div className={`relative w-full rounded-3xl p-6 shadow-2xl overflow-hidden border border-white/10 flex flex-col sm:flex-row items-center justify-between gap-6 transition-all duration-500
                ${canRestore 
                    ? 'bg-gradient-to-br from-rose-600 to-red-900 shadow-red-500/20'  // Broken/Restore Mode
                    : stats.currentStreak > 0
                        ? 'bg-gradient-to-br from-orange-500 to-amber-600 shadow-orange-500/30' // Active Mode
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800' // Inactive Mode
                }
            `}>
                {/* Background Effects */}
                {(stats.currentStreak > 0 || canRestore) && (
                    <div className="absolute top-0 right-0 w-64 h-64 bg-white/10 rounded-full blur-3xl -mr-16 -mt-16 pointer-events-none"></div>
                )}

                <div className="flex items-center gap-5 z-10">
                    <div className={`text-5xl ${stats.currentStreak > 0 || canRestore ? 'animate-bounce' : 'grayscale opacity-50'}`}>
                        🔥
                    </div>
                    <div>
                        <p className={`text-xs font-bold uppercase tracking-widest ${
                            stats.currentStreak > 0 || canRestore ? 'text-white/80' : 'text-slate-400'
                        }`}>
                            {canRestore ? "CRITICAL ALERT" : "Current Streak"}
                        </p>
                        <h3 className={`text-4xl font-black ${
                            stats.currentStreak > 0 || canRestore ? 'text-white' : 'text-slate-800 dark:text-white'
                        }`}>
                            {canRestore ? stats.archivedStreak : stats.currentStreak} <span className="text-lg font-bold opacity-70">Days</span>
                        </h3>
                        <p className={`text-xs mt-1 ${
                            stats.currentStreak > 0 || canRestore ? 'text-white/90' : 'text-slate-500'
                        }`}>
                            {canRestore 
                                ? "You missed yesterday! Use a shield before attempting a quiz to repair ." 
                                : `Your personal best is ${stats.maxStreak} days.`}
                        </p>
                    </div>
                </div>

                {/* INTEGRATED ACTION BUTTON */}
                <div className="z-10 w-full sm:w-auto">
                    {canRestore ? (
                        <button 
                            onClick={handleUseShield}
                            disabled={actionLoading}
                            className="w-full sm:w-auto px-6 py-3 bg-white text-red-600 font-black rounded-xl shadow-lg hover:bg-red-50 transition-all transform hover:scale-105 active:scale-95 flex items-center justify-center gap-2"
                        >
                            {actionLoading ? "Repairing..." : "🛡️ REPAIR STREAK"}
                        </button>
                    ) : (
                        <div className={`px-4 py-2 rounded-xl text-xs font-bold border backdrop-blur-md flex items-center gap-2 ${
                            stats.currentStreak > 0 
                                ? 'bg-white/20 text-white border-white/30' 
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                        }`}>
                            {stats.currentStreak > 0 ? "🔥 Streak Active" : "🌑 No Active Streak"}
                        </div>
                    )}
                </div>
            </div>

            {/* 3. SECONDARY STATS ROW (Shields, XP, Rank) */}
            <div className="grid grid-cols-3 gap-4">
                
                {/* Shields */}
                <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-gray-100 dark:border-slate-800 shadow-sm flex flex-col items-center justify-center">
                    <span className="text-xl mb-1">🛡️</span>
                    <p className="text-[9px] uppercase font-bold text-slate-400 tracking-wider">Shields</p>
                    <p className="text-lg font-black text-blue-600 dark:text-blue-400">{stats.streakShields}</p>
                </div>

                {/* XP */}
                <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-gray-100 dark:border-slate-800 shadow-sm flex flex-col items-center justify-center">
                    <span className="text-xl mb-1">⚡</span>
                    <p className="text-[9px] uppercase font-bold text-slate-400 tracking-wider">Total XP</p>
                    <p className="text-lg font-black text-purple-600 dark:text-purple-400">{stats.totalPoints}</p>
                </div>

                {/* Rank */}
                <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-gray-100 dark:border-slate-800 shadow-sm flex flex-col items-center justify-center">
                    <span className="text-xl mb-1">🏆</span>
                    <p className="text-[9px] uppercase font-bold text-slate-400 tracking-wider">Rank</p>
                    <p className="text-lg font-black text-amber-500">#{rank}</p>
                </div>

            </div>
          </div>
        </div>

        {/* --- ASSIGNMENTS --- */}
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
               const subData = userSubmissions[q.id]; 
               const hasScore = subData !== undefined;
               const score = subData?.score || 0;

               return (
                 <div key={q.id} className="bg-white dark:bg-slate-900 rounded-3xl p-1 border border-gray-100 dark:border-slate-800 shadow-xl hover:shadow-2xl transition-all duration-300 flex flex-col h-full group relative overflow-hidden">
                   <div className={`h-1.5 rounded-t-2xl w-full ${
                       q.status === 'LIVE' || q.status === 'RESUME' ? 'bg-gradient-to-r from-blue-500 to-purple-500' : 
                       q.status === 'COMPLETED' ? 'bg-gradient-to-r from-emerald-400 to-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
                   }`}></div>
                   <div className="p-6 flex flex-col flex-grow relative z-10">
                       <div className="flex justify-between items-start mb-4">
                          <span className="text-[10px] font-black tracking-widest text-slate-400 uppercase bg-slate-100 dark:bg-slate-800 px-2 py-1 rounded">{q.topic}</span>
                          {q.status === 'LIVE' && (<span className="flex h-2 w-2 relative"><span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span><span className="relative inline-flex rounded-full h-2 w-2 bg-red-500"></span></span>)}
                          {/* 🟢 FIX 3: Add Resume Indicator */}
                          {q.status === 'RESUME' && <span className="text-lg animate-pulse">⏯</span>}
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
                         {/* 🟢 FIX 4: Add Resume Button */}
                         {q.status === 'RESUME' && (
                           <button onClick={() => navigate(`/quiz/${q.id}`)} className="w-full py-3 bg-orange-500 text-white rounded-xl font-bold text-sm hover:bg-orange-600 hover:scale-[1.02] active:scale-95 transition shadow-lg flex items-center justify-center gap-2"><span>⏯</span> Resume Mission</button>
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
      {/* 🟢 NEW: Dashboard Footer */}
      <footer className="py-8 text-center border-t border-gray-200 dark:border-slate-800 mt-auto bg-white/50 dark:bg-slate-900/50 backdrop-blur-sm">
        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Technical Support</p>
        <a href="mailto:aswaaiitp23@iitk.ac.in" className="text-xs font-mono text-slate-500 hover:text-purple-600 dark:text-slate-400 dark:hover:text-purple-400 transition-colors">
          aswaaiitp23@iitk.ac.in
        </a>
      </footer>
      <LeaderboardOverlay 
        isOpen={showLeaderboard} 
        onClose={() => setShowLeaderboard(false)} 
      />
    </div>
  );
}