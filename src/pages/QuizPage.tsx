import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTheme } from '../ThemeContext';
import { auth } from '../firebase'; 
import { isAdmin } from '../config'; 

type QuizMode = 'TAKE' | 'REVIEW_RESTRICTED' | 'REVIEW_FULL';

export default function QuizPage() {
  const navigate = useNavigate();
  const { quizId } = useParams();
  const { theme, toggleTheme } = useTheme();
  
  // Data State
  const [questions, setQuestions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  
  // Progress State
  const [currentQ, setCurrentQ] = useState(0);
  const [timeLeft, setTimeLeft] = useState<number>(0);
  const [answers, setAnswers] = useState<{[key: string]: any}>({}); 
  const [mode, setMode] = useState<QuizMode>('TAKE');
  
  // Score State
  const [score, setScore] = useState<number | null>(null);
  const [totalPoints, setTotalPoints] = useState<number>(0);
  
  const [mediaIndex, setMediaIndex] = useState(0);
  const [selectedLeft, setSelectedLeft] = useState<number | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);

  // Slider Ref
  const sliderRef = useRef<HTMLDivElement>(null);

  const scrollSlider = (direction: 'left' | 'right') => {
    if (sliderRef.current) {
      const scrollAmount = sliderRef.current.offsetWidth * 0.8; 
      sliderRef.current.scrollBy({
        left: direction === 'left' ? -scrollAmount : scrollAmount,
        behavior: 'smooth'
      });
    }
  };

  // 1. AUTH CHECK
  useEffect(() => {
      const unsubscribe = auth.onAuthStateChanged((user) => {
        if (!user) {
          navigate('/login');
          setCheckingAuth(false);
        }
      });
      return () => unsubscribe();
    }, [navigate]);

  // 2. INIT & DATA FETCHING
  useEffect(() => {
    const init = async () => {
      const user = auth.currentUser;
      if (!quizId || !user) return;
      
      try {
        const start = Date.now();
        
        // 🔒 SECURITY FIX: Get Token
        const token = await user.getIdToken();

        const res = await fetch('/api/get-quiz', {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}` // <--- Header Added
            },
            body: JSON.stringify({ 
                quizId, 
                userId: user.uid 
            })
        });

        if (!res.ok) throw new Error("Failed to load quiz");
        
        const data = await res.json();
        
        // Ensure at least 500ms loading state for smoothness
        const elapsed = Date.now() - start;
        if (elapsed < 500) await new Promise(r => setTimeout(r, 500 - elapsed));
        
        setQuestions(data.questions);
        setMode(data.mode as QuizMode);
        setTimeLeft(data.timeLeft);
        
        if (data.savedAnswers) setAnswers(data.savedAnswers);
        
        setScore(data.score);
        setTotalPoints(data.totalPoints || 0);

        setLoading(false);

      } catch (err) {
        console.error("Init Error:", err);
        alert("Error loading mission data.");
        navigate('/student');
      }
    };
    init();
  }, [quizId, navigate]);

  // 3. RESTORE FROM LOCAL STORAGE
  useEffect(() => {
    if (!loading && mode === 'TAKE') {
      const localBackup = localStorage.getItem(`quiz_backup_${quizId}`);
      if (localBackup) {
        try {
          const parsed = JSON.parse(localBackup);
          setAnswers(prev => ({ ...prev, ...parsed }));
        } catch (e) {
          console.error("Failed to restore backup", e);
        }
      }
    }
  }, [loading, mode, quizId]);

  // 4. AUTO-SAVE TO LOCAL STORAGE
  useEffect(() => {
    if (mode === 'TAKE' && Object.keys(answers).length > 0) {
      localStorage.setItem(`quiz_backup_${quizId}`, JSON.stringify(answers));
    }
  }, [answers, mode, quizId]);

  // 5. LOCAL TIMER
  useEffect(() => {
    if (loading || mode !== 'TAKE' || timeLeft <= 0) return;
    const timer = setInterval(() => {
        setTimeLeft(prev => {
            if (prev <= 1) {
                clearInterval(timer);
                handleSubmit(true); 
                return 0;
            }
            return prev - 1;
        });
    }, 1000);
    return () => clearInterval(timer);
  }, [loading, mode, timeLeft]);

  // 6. SUBMIT
  const handleSubmit = async (auto = false) => {
    if (mode !== 'TAKE') return;
    const user = auth.currentUser;
    if (!user) return;

    setLoading(true);

    try {
        // 🔒 SECURITY FIX: Get Token
        const token = await user.getIdToken();

        const res = await fetch('/api/submit-quiz', {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}` // <--- Header Added
            },
            body: JSON.stringify({
                quizId,
                userId: user.uid,
                userEmail: user.email, 
                answers
            })
        });

        const result = await res.json();
        
        if (res.ok) {
            localStorage.removeItem(`quiz_backup_${quizId}`);
            alert(auto ? "Time Expired. Mission Data Saved." : "Mission Data Encrypted and Saved. Results will be declassified after the deadline.");
            navigate('/student');
        } else {
            throw new Error(result.error);
        }

    } catch (e: any) {
        console.error("Submit Error:", e);
        alert(e.message || "Submission failed");
        setLoading(false);
    }
  };

  const formatTime = (s: number) => `${Math.floor(s / 60)}:${s % 60 < 10 ? '0' : ''}${s % 60}`;
  const handleAnswer = (val: any) => { if (mode === 'TAKE') setAnswers({ ...answers, [currentQ]: val }); };
  
  const handleMatch = (leftIdx: number, rightVal: string) => {
      if (mode !== 'TAKE') return;
      const currentMatches = (answers[currentQ] as Record<string, string>) || {};
      const newMatches = { ...currentMatches, [leftIdx]: rightVal };
      setAnswers({ ...answers, [currentQ]: newMatches });
      setSelectedLeft(null);
  };

  // ✅ HELPER: Optimize Cloudinary Images
  const getOptimizedUrl = (url: string) => {
    if (!url) return "";
    if (url.includes('.pdf')) return url; // Don't touch PDFs
    
    // Inject optimization params after '/upload/'
    // w_800: Resize width to 800px (good for laptop/mobile)
    // f_auto: Convert to WebP (smaller file size)
    // q_auto: Intelligent compression (human eye can't see diff)
    return url.replace('/upload/', '/upload/w_1600,f_auto,q_auto/');
  };

  const q = questions[currentQ];

  // ✅ HELPER: Get Badge Info
  const getPointsBadge = () => {
    const maxPoints = Number(q.points) || 1;

    // 1. LIVE MODE: Just show potential points
    if (mode === 'TAKE' || mode === 'REVIEW_RESTRICTED') {
        return {
            text: `${maxPoints} Points`,
            className: "bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800"
        };
    }

    // 2. EXPIRED MODE: Calculate Obtained Score
    let earned = 0;
    const userAns = answers[currentQ];

    if (userAns !== undefined && userAns !== null && userAns !== "") {
        if (q.type === 'MCQ') {
            if (Number(userAns) === Number(q.correctIndex)) earned = maxPoints;
        } else if (q.type === 'FIB') {
            const safeUser = String(userAns).trim().toLowerCase();
            const safeCorrect = String(q.correctAnswer || "").trim().toLowerCase();
            if (safeUser === safeCorrect) earned = maxPoints;
        } else if (q.type === 'MATCH' && q.matchPairs) {
            let allCorrect = true;
            q.matchPairs.forEach((pair: any, idx: number) => {
                const userVal = (userAns as Record<string, string>)[idx];
                if (String(userVal).trim() !== String(pair.right).trim()) allCorrect = false;
            });
            if (allCorrect) earned = maxPoints;
        }
    }

    const isCorrect = earned === maxPoints;
    return {
        text: `${earned} / ${maxPoints} Points`,
        className: isCorrect 
            ? "bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 border-green-200 dark:border-green-800"
            : "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400 border-red-200 dark:border-red-800"
    };
  };
  
  // SKELETON LOADER UI
  if (loading) return (
    <div className="min-h-screen bg-gray-50 dark:bg-slate-900 font-sans flex flex-col transition-colors duration-500">
        <header className="px-6 py-4 flex justify-between items-center border-b border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="flex gap-4">
                <div className="h-6 w-24 bg-gray-200 dark:bg-slate-800 rounded animate-pulse"></div>
                <div className="h-6 w-16 bg-gray-200 dark:bg-slate-800 rounded animate-pulse"></div>
            </div>
            <div className="h-8 w-20 bg-gray-200 dark:bg-slate-800 rounded animate-pulse"></div>
        </header>
        <main className="flex-grow flex flex-col items-center justify-start pt-10 p-6">
            <div className="w-full max-w-4xl">
                <div className="w-full h-1 bg-gray-200 dark:bg-slate-800 rounded-full mb-8 overflow-hidden">
                    <div className="h-full w-1/3 bg-gray-300 dark:bg-slate-700 animate-pulse"></div>
                </div>
                <div className="bg-white dark:bg-slate-900 p-8 rounded-3xl shadow-xl border border-gray-100 dark:border-slate-800">
                    <div className="h-8 w-3/4 bg-gray-200 dark:bg-slate-800 rounded mb-8 animate-pulse"></div>
                    <div className="space-y-4">
                        {[1, 2, 3, 4].map(i => (
                            <div key={i} className="h-16 w-full bg-gray-100 dark:bg-slate-800 rounded-xl animate-pulse"></div>
                        ))}
                    </div>
                </div>
            </div>
        </main>
        <div className="fixed bottom-0 left-0 w-full bg-white dark:bg-slate-900 border-t border-gray-200 dark:border-slate-800 p-4">
             <div className="max-w-4xl mx-auto flex justify-between">
                 <div className="h-10 w-24 bg-gray-200 dark:bg-slate-800 rounded-xl animate-pulse"></div>
                 <div className="h-10 w-24 bg-gray-200 dark:bg-slate-800 rounded-xl animate-pulse"></div>
             </div>
        </div>
    </div>
  );

  if (!q) return null;

  const isPDF = (url: string) => url?.toLowerCase().includes('.pdf');
  const hasMedia = q?.media && q.media.length > 0;
  const currentMediaUrl = hasMedia ? q.media[mediaIndex] : null;
  const pointBadge = getPointsBadge(); 

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-slate-900 transition-colors duration-500 font-sans flex flex-col">
      {/* HEADER */}
      <header className={`px-6 py-4 flex justify-between items-center border-b sticky top-0 z-20 ${
          mode === 'TAKE' ? 'bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-700' :
          mode === 'REVIEW_RESTRICTED' ? 'bg-amber-50 dark:bg-amber-900/20 border-amber-200' :
          'bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200'
      }`}>
        <div className="flex items-center gap-4">
          <span className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider ${
              mode === 'TAKE' ? 'bg-cyan-100 dark:bg-cyan-900/30 text-cyan-700 dark:text-cyan-400' :
              mode === 'REVIEW_RESTRICTED' ? 'bg-amber-100 text-amber-700' :
              'bg-emerald-100 text-emerald-700'
          }`}>
              {mode === 'TAKE' ? 'Live Mission' : mode === 'REVIEW_RESTRICTED' ? 'Submitted' : 'Graded'}
          </span>
          <span className="text-slate-500 dark:text-slate-400 text-sm font-mono">Q{currentQ + 1} / {questions.length}</span>
        </div>
        
        <div className="flex items-center gap-6">
          {/* Score Logic */}
          {mode === 'REVIEW_FULL' && (
             <div className="flex flex-col items-end">
                <span className="text-[10px] uppercase font-bold text-slate-400">Score</span>
                <span className="text-xl font-black text-emerald-500">
                   {score !== null ? score : 0} <span className="text-sm text-slate-400">/ {totalPoints}</span>
                </span>
             </div>
          )}
          {mode === 'REVIEW_RESTRICTED' && (
             <div className="flex flex-col items-end">
                <span className="text-[10px] uppercase font-bold text-slate-400">Score</span>
                <span className="text-lg font-bold text-amber-500 italic">
                   Hidden
                </span>
             </div>
          )}
          {mode === 'TAKE' && (
             <div className={`font-mono text-xl font-bold w-16 text-right ${timeLeft < 60 ? 'text-red-500 animate-pulse' : 'text-slate-800 dark:text-white'}`}>
                {formatTime(timeLeft)}
             </div>
          )}
          <button onClick={toggleTheme} className="text-xl">{theme === 'dark' ? '☀️' : '🌙'}</button>
        </div>
      </header>

      {/* MAIN CONTENT */}
      <main className="flex-grow flex flex-col items-center justify-start pt-10 p-6 overflow-y-auto">
        <div className="w-full max-w-4xl mb-20">
            <div className="w-full h-1 bg-gray-200 dark:bg-slate-800 rounded-full mb-8">
                <div className="h-full bg-cyan-500 transition-all duration-300" style={{ width: `${((currentQ + 1) / questions.length) * 100}%` }}></div>
            </div>

            <div className="bg-white dark:bg-slate-800 p-8 rounded-3xl shadow-xl border border-gray-100 dark:border-slate-700 relative overflow-hidden">
                
                {/* Review Mode Banner */}
                {mode === 'REVIEW_RESTRICTED' && (
                    <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-sm flex items-center justify-center font-bold">
                        🔒 Results hidden until mission expires.
                    </div>
                )}

                {hasMedia && (
                    <div className="mb-8 relative group mt-4 h-[400px] w-full bg-gray-100 dark:bg-slate-900 rounded-xl overflow-hidden flex items-center justify-center border border-slate-200 dark:border-slate-700">
                        {isPDF(currentMediaUrl) ? <iframe src={currentMediaUrl} className="w-full h-full" /> : <img src={getOptimizedUrl(currentMediaUrl)} className="w-full h-full object-contain" />}
                        {q.media.length > 1 && (
                            <>
                                <button onClick={() => setMediaIndex(i => i === 0 ? q.media.length - 1 : i - 1)} className="absolute left-4 p-2 bg-black/50 text-white rounded-full">←</button>
                                <button onClick={() => setMediaIndex(i => i === q.media.length - 1 ? 0 : i + 1)} className="absolute right-4 p-2 bg-black/50 text-white rounded-full">→</button>
                            </>
                        )}
                        {/* PDF Fallback Link */}
                        {isPDF(currentMediaUrl) && (
                            <div className="absolute bottom-4 right-4 z-10">
                                <a href={currentMediaUrl} target="_blank" rel="noreferrer" className="bg-slate-900 text-white text-xs px-3 py-2 rounded-lg shadow hover:bg-black">
                                    Download PDF ⬇
                                </a>
                            </div>
                        )}
                    </div>
                )}

                {/* ✅ DYNAMIC POINTS BADGE */}
                <div className="mb-2">
                    <span className={`inline-block px-2 py-1 rounded text-xs font-bold border ${pointBadge.className}`}>
                        {pointBadge.text}
                    </span>
                </div>

                <h2 className="text-xl md:text-2xl font-bold text-slate-900 dark:text-white leading-relaxed mb-8">
                    <span className="text-cyan-500 mr-2">Q{currentQ + 1}.</span> {q.text}
                </h2>

                {/* 1. MCQ RENDERER */}
                {(!q.type || q.type === 'MCQ') && (
                    <div className="grid gap-3">
                        {q.options?.map((opt: string, idx: number) => {
                            const isSelected = answers[currentQ] === idx;
                            
                            let styleClass = "bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-600";
                            let dotClass = "border-slate-400";

                            if (mode === 'TAKE') {
                                if (isSelected) {
                                    styleClass = "bg-cyan-50 dark:bg-cyan-900/20 border-cyan-500 text-cyan-700 dark:text-cyan-400";
                                    dotClass = "border-cyan-500 bg-cyan-500 text-white";
                                }
                            }
                            else if (mode === 'REVIEW_RESTRICTED') {
                                if (isSelected) {
                                    styleClass = "bg-amber-50 dark:bg-amber-900/20 border-amber-500 text-amber-700 dark:text-amber-400";
                                    dotClass = "border-amber-500 bg-amber-500 text-white";
                                }
                            }
                            else if (mode === 'REVIEW_FULL') {
                                const isCorrect = q.correctIndex === idx;
                                if (isCorrect) {
                                    styleClass = "bg-green-50 dark:bg-green-900/20 border-green-500 text-green-700 dark:text-green-400";
                                    dotClass = "border-green-500 bg-green-500 text-white";
                                } else if (isSelected) {
                                    styleClass = "bg-red-50 dark:bg-red-900/20 border-red-500 text-red-700 dark:text-red-400";
                                    dotClass = "border-red-500 bg-red-500 text-white";
                                }
                            }

                            return (
                                <button key={idx} onClick={() => handleAnswer(idx)} disabled={mode !== 'TAKE'}
                                    className={`w-full text-left p-4 rounded-xl border transition-all font-medium flex items-center gap-4 ${styleClass}`}>
                                    <div className={`w-6 h-6 rounded-full border-2 flex items-center justify-center text-[10px] ${dotClass}`}>
                                        {String.fromCharCode(65 + idx)}
                                    </div>
                                    <span>{opt}</span>
                                    {mode === 'REVIEW_FULL' && q.correctIndex === idx && <span className="ml-auto text-green-500 font-bold">✓</span>}
                                    {mode === 'REVIEW_FULL' && isSelected && q.correctIndex !== idx && <span className="ml-auto text-red-500 font-bold">✗</span>}
                                </button>
                            );
                        })}
                    </div>
                )}

                {/* 2. MATCH RENDERER */}
                {q.type === 'MATCH' && (
                    <div className="flex flex-col gap-6">
                        <div className="grid grid-cols-2 gap-4 md:gap-12">
                            {/* LEFT COLUMN */}
                            <div className="flex flex-col gap-3">
                                <h4 className="text-xs font-bold text-slate-400 uppercase text-center tracking-widest mb-2">Column A</h4>
                                {q.matchPairs?.map((pair: any, idx: number) => {
                                    const currentMatches = (answers[currentQ] as Record<string, string>) || {};
                                    const matchedValue = currentMatches[idx];
                                    const isSelected = selectedLeft === idx;

                                    return (
                                        <button 
                                            key={idx}
                                            disabled={mode !== 'TAKE'}
                                            onClick={() => setSelectedLeft(idx)}
                                            className={`relative w-full p-4 rounded-xl border text-left text-sm font-medium transition-all flex justify-between items-center
                                                ${isSelected 
                                                    ? 'border-cyan-500 bg-cyan-50 dark:bg-cyan-900/20 ring-2 ring-cyan-200 dark:ring-cyan-900' 
                                                    : matchedValue 
                                                        ? 'border-purple-500 bg-purple-50 dark:bg-purple-900/20 text-purple-700 dark:text-purple-300' 
                                                        : 'bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-700 hover:border-cyan-300'
                                                }`}
                                        >
                                            <span className="font-bold mr-2 text-slate-400">{idx + 1}.</span>
                                            <span>{pair.left}</span>
                                            {matchedValue && <span className="text-[10px] bg-purple-200 dark:bg-purple-800 text-purple-800 dark:text-purple-200 px-2 py-0.5 rounded-full ml-2">Matched</span>}
                                        </button>
                                    );
                                })}
                            </div>

                            {/* RIGHT COLUMN */}
                            <div className="flex flex-col gap-3">
                                <h4 className="text-xs font-bold text-slate-400 uppercase text-center tracking-widest mb-2">Column B</h4>
                                {q.matchPairs?.map((pair: any, idx: number) => {
                                    // The backend has already scrambled 'pair.right' for TAKE mode
                                    const rightVal = pair.right;
                                    
                                    const currentMatches = (answers[currentQ] as Record<string, string>) || {};
                                    const isUsed = Object.values(currentMatches).includes(rightVal);
                                    const isLinkedToSelection = selectedLeft !== null && currentMatches[selectedLeft] === rightVal;

                                    return (
                                        <button
                                            key={idx}
                                            disabled={mode !== 'TAKE' || selectedLeft === null}
                                            onClick={() => selectedLeft !== null && handleMatch(selectedLeft, rightVal)}
                                            className={`w-full p-4 rounded-xl border text-left text-sm font-medium transition-all
                                                ${isLinkedToSelection 
                                                    ? 'bg-purple-500 text-white border-purple-500 shadow-md transform scale-105' 
                                                    : isUsed 
                                                        ? 'bg-gray-100 dark:bg-slate-800 text-gray-400 border-gray-200 cursor-not-allowed opacity-60' 
                                                        : selectedLeft !== null 
                                                            ? 'bg-white dark:bg-slate-800 border-dashed border-2 border-cyan-300 hover:border-cyan-500 hover:bg-cyan-50 dark:hover:bg-cyan-900/10 cursor-pointer animate-pulse' 
                                                            : 'bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-700 opacity-50'
                                                }`}
                                        >
                                            {rightVal}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        {/* REVIEW MODE: SHOW CORRECT ANSWER */}
                        {mode === 'REVIEW_FULL' && (
                             <div className="mt-4 p-5 bg-green-50 dark:bg-green-900/10 border border-green-200 dark:border-green-800 rounded-xl">
                                <h4 className="font-bold text-green-800 dark:text-green-300 mb-3 flex items-center gap-2">
                                    <span>✅</span> Official Solution Key
                                </h4>
                                <div className="grid gap-2">
                                    {q.matchPairs.map((p: any, i: number) => (
                                        <div key={i} className="flex items-center gap-3 text-sm text-green-900 dark:text-green-200 bg-white/50 dark:bg-black/20 p-2 rounded-lg">
                                            <span className="font-bold">{p.left}</span>
                                            <span className="text-green-400">→</span>
                                            <span className="font-mono bg-green-100 dark:bg-green-900 px-2 py-1 rounded">{p.right}</span>
                                        </div>
                                    ))}
                                </div>
                             </div>
                        )}
                        
                        {/* USER SELECTIONS REVIEW */}
                        {mode !== 'TAKE' && (
                            <div className="mt-2 p-4 bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-xl">
                                <h4 className="font-bold text-slate-500 text-xs uppercase mb-3">Your Matches</h4>
                                <div className="space-y-2">
                                    {q.matchPairs.map((p: any, i: number) => {
                                        const userVal = (answers[currentQ] as Record<string, string>)?.[i];
                                        return (
                                            <div key={i} className="flex justify-between text-sm">
                                                <span>{p.left}</span>
                                                <span className={`${userVal ? 'text-purple-600 font-bold' : 'text-slate-400 italic'}`}>
                                                    {userVal || "(No Match)"}
                                                </span>
                                            </div>
                                        )
                                    })}
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {/* 3. FIB RENDERER */}
                {q.type === 'FIB' && (
                    <div>
                        <input type="text" placeholder={mode === 'TAKE' ? "Type answer..." : "No Answer"} 
                            className={`w-full p-4 text-lg border-2 rounded-xl outline-none font-mono bg-gray-50 dark:bg-slate-900 dark:text-white border-gray-200 dark:border-slate-600 focus:border-cyan-500`}
                            value={answers[currentQ] as string || ''} onChange={(e) => handleAnswer(e.target.value)} disabled={mode !== 'TAKE'} />
                        
                        {mode === 'REVIEW_FULL' && (
                            <div className="mt-4 p-4 bg-green-50 dark:bg-green-900/10 border border-green-200 rounded-xl text-green-700">
                                <strong>Correct Answer:</strong> {q.correctAnswer}
                            </div>
                        )}
                    </div>
                )}

                {/* SOLUTION SLIDER */}
                {mode === 'REVIEW_FULL' && q.solutionMedia && q.solutionMedia.length > 0 && (
                  <div className="mt-10 pt-8 border-t-2 border-dashed border-slate-100 dark:border-slate-700">
                    <div className="flex justify-between items-end mb-6">
                      <div>
                        <h4 className="text-sm font-black text-slate-900 dark:text-white uppercase tracking-tighter flex items-center gap-2">
                          <span className="p-1.5 bg-emerald-100 dark:bg-emerald-900/40 rounded-md text-emerald-600">📖</span>
                          Solution Deep-Dive
                        </h4>
                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">
                          {q.solutionMedia.length} declassified files • Swipe or use arrows
                        </p>
                      </div>

                      <div className="hidden md:flex gap-2">
                        <button onClick={() => scrollSlider('left')} className="w-8 h-8 rounded-full border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">←</button>
                        <button onClick={() => scrollSlider('right')} className="w-8 h-8 rounded-full border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">→</button>
                      </div>
                    </div>

                    <div className="relative">
                      <div ref={sliderRef} className="flex gap-4 overflow-x-auto snap-x snap-mandatory scrollbar-hide pb-4 px-2 scroll-smooth">
                        {q.solutionMedia.map((url: string, index: number) => {
                          const isFilePDF = isPDF(url);
                          // Apply optimization for solution images as well
                          const optimizedUrl = isFilePDF ? url : getOptimizedUrl(url);

                          return (
                            <div key={index} className="flex-shrink-0 w-[100%] md:w-[100%] snap-center">
                              <div className="flex items-center justify-between mb-2 px-1">
                                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Part {index + 1}</span>
                                <a href={url} target="_blank" rel="noreferrer" className="text-[10px] font-bold text-cyan-600 hover:underline">Full View ↗</a>
                              </div>
                              
                              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden shadow-sm h-[500px] flex flex-col">
                                {isFilePDF ? (
                                  <iframe src={`https://docs.google.com/viewer?url=${encodeURIComponent(url)}&embedded=true`} className="w-full h-full" title={`Solution PDF ${index}`} />
                                ) : (
                                  <div className="flex-1 bg-slate-50 dark:bg-slate-900/50 flex items-center justify-center overflow-hidden p-2">
                                    <img src={optimizedUrl} alt={`Step ${index + 1}`} className="max-w-full max-h-full object-contain rounded-lg shadow-sm" loading="lazy" />
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
            </div>
        </div>
      </main>
      
      {/* Footer Nav */}
      <div className="fixed bottom-0 left-0 w-full bg-white/80 dark:bg-slate-900/80 backdrop-blur-md border-t border-gray-200 dark:border-slate-800 p-4 z-30">
        <div className="max-w-4xl mx-auto flex justify-between">
            <button onClick={() => setCurrentQ(Math.max(0, currentQ - 1))} disabled={currentQ === 0} className="px-6 py-3 rounded-xl font-bold text-slate-500 hover:bg-gray-100 dark:hover:bg-slate-800 disabled:opacity-30">Previous</button>
            {currentQ === questions.length - 1 ? (
                mode === 'TAKE' ? 
                <button onClick={() => handleSubmit(false)} className="px-8 py-3 bg-gradient-to-r from-emerald-500 to-green-600 text-white font-bold rounded-xl shadow-lg hover:scale-105 transition">Submit</button> :
                <button onClick={() => navigate('/student')} className="px-8 py-3 bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold rounded-xl shadow-lg">Exit</button>
            ) : (
                <button onClick={() => setCurrentQ(Math.min(questions.length - 1, currentQ + 1))} className="px-8 py-3 bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold rounded-xl shadow-lg hover:scale-105 transition">Next</button>
            )}
        </div>
      </div>
    </div>
  );
}