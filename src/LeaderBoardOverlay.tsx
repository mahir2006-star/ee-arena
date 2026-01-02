import React, { useEffect, useState } from 'react';
import { auth } from './firebase'; // Adjust path if needed

export default function LeaderboardOverlay({ isOpen, onClose }: { isOpen: boolean, onClose: () => void }) {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setLoading(true);
      setError(null);
      
      const fetchLeaderboard = async () => {
        const user = auth.currentUser;
        if (!user) {
            setError("You must be logged in.");
            setLoading(false);
            return;
        }

        try {
            const token = await user.getIdToken();

            const res = await fetch('/api/get-leaderboard', { 
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                }
            });

            const result = await res.json();
            
            if (!res.ok) throw new Error(result.error || "Failed to fetch leaderboard");
            
            setData(result.leaderboard || []); 

        } catch (err: any) {
            console.error("Leaderboard UI Error:", err);
            setError(err.message);
        } finally {
            setLoading(false);
        }
      };

      fetchLeaderboard();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md animate-fade-in">
      <div className="bg-white dark:bg-slate-900 w-full max-w-2xl rounded-[40px] shadow-2xl flex flex-col h-[80vh] border border-slate-200 dark:border-slate-800 overflow-hidden">
        
        {/* Header */}
        <div className="p-8 flex justify-between items-center border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-2xl font-black italic tracking-tighter">LEADERBOARD</h2>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Global Rankings</p>
          </div>
          <button onClick={onClose} className="w-10 h-10 flex items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 font-bold hover:bg-red-500 hover:text-white transition">✕</button>
        </div>

        {/* Content Area */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {loading ? (
            <div className="h-full flex flex-col items-center justify-center gap-4">
               <div className="w-8 h-8 border-4 border-purple-500 border-t-transparent rounded-full animate-spin"></div>
               <div className="text-purple-500 font-bold animate-pulse uppercase text-xs tracking-widest">Ranking Cadets...</div>
            </div>
          ) : error ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-6">
               <span className="text-2xl mb-2">⚠️</span>
               <p className="text-red-500 font-bold text-sm">{error}</p>
               <p className="text-[10px] text-slate-500 mt-2 uppercase">Check if database indexes are still building in Firebase Console</p>
            </div>
          ) : data.length === 0 ? (
            <div className="h-full flex items-center justify-center text-slate-400 font-bold italic">NO DATA RECOVERED</div>
          ) : (
            data.map((item, idx) => (
              // 🟢 CHANGE 1: Styling uses item.rank so all #1s get gold
              <div key={idx} className={`flex items-center justify-between p-4 rounded-2xl border transition-all ${item.rank === 1 ? 'bg-yellow-50 border-yellow-200 dark:bg-yellow-900/10 dark:border-yellow-900/50' : 'bg-slate-50 dark:bg-slate-800/50 border-transparent'}`}>
                <div className="flex items-center gap-4">
                  
                  {/* 🟢 CHANGE 2: Display item.rank to handle ties correctly */}
                  <span className={`w-8 font-black italic ${item.rank === 1 ? 'text-yellow-600' : 'text-slate-400'}`}>
                    #{item.rank}
                  </span>
                  
                  <div>
                    <p className="font-bold text-sm leading-none">{item.id}</p>
                    <span className="text-[9px] font-bold uppercase text-purple-500">Level {item.level}</span>
                  </div>
                </div>
                <div className="flex gap-8 text-right">
                  <div>
                    <p className="text-[9px] font-bold text-slate-400 uppercase">Best Streak</p>
                    <p className="font-black text-orange-500 leading-none">{item.maxStreak} 🔥</p>
                  </div>
                  <div>
                    <p className="text-[9px] font-bold text-slate-400 uppercase">Total XP</p>
                    {/* 🟢 CHANGE 3: Use totalPoints to match backend API */}
                    <p className="font-black text-purple-600 leading-none">{item.totalPoints}</p>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}