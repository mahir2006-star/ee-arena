import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { auth } from '../../firebase'; 
import { signOut } from 'firebase/auth';
import { useTheme } from '../../ThemeContext';
import { isAdmin } from '../../config';
import LeaderboardOverlay from '../../LeaderBoardOverlay';
import { 
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, ResponsiveContainer, 
  PieChart, Pie, Cell, Legend 
} from 'recharts';

// --- TYPES ---
interface QuizMeta {
  id: string;
  title: string;
  topic: string;
  status: 'LIVE' | 'CLOSED' | 'UPCOMING' | 'EXPIRED'; 
  questionsCount: number;
  visibleAt?: any; 
  expiryDate?: any; 
}

interface Submission {
  id: string;
  userId: string;
  email?: string;
  score: number;
  submittedAt: any;
  status: string;
  answers: Record<string, any> | any[];
}

interface Question {
  id: string;
  text: string;
  type: 'MCQ' | 'FIB' | 'MATCH';
  points: number | string;
  options?: string[];
  correctIndex?: number;
  correctAnswer?: string;
  matchPairs?: { left: string; right: string }[];
}

interface PendingUser {
    uid: string;
    email: string;
    name: string;
}

export default function AdminDashboard() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const user = auth.currentUser;

  const [view, setView] = useState<'LIST' | 'ANALYTICS'>('LIST');
  const [selectedQuiz, setSelectedQuiz] = useState<QuizMeta | null>(null);
  const [quizzes, setQuizzes] = useState<QuizMeta[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [quizQuestions, setQuizQuestions] = useState<Question[]>([]);
  
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false); 
  
  const [selectedSubmission, setSelectedSubmission] = useState<Submission | null>(null);
  const [showLeaderboard, setShowLeaderboard] = useState(false);

  // 🟢 NEW STATE FOR PENDING MODAL
  const [showPendingModal, setShowPendingModal] = useState(false);
  const [pendingUsers, setPendingUsers] = useState<PendingUser[]>([]);
  const [pendingLoading, setPendingLoading] = useState(false);

  useEffect(() => {
    const checkAuth = async () => {
        if (!user) { navigate('/login'); return; }
        if (!isAdmin(user.email)) { navigate('/student'); } 
        else { fetchQuizzes(); }
    };
    checkAuth();
  }, [user, navigate]);

  // --- HELPERS ---
  const formatDate = (dateInput: any) => {
    if (!dateInput) return 'N/A';
    let dateObj: Date | null = null;
    try {
      if (typeof dateInput === 'object' && 'seconds' in dateInput) {
        dateObj = new Date(dateInput.seconds * 1000);
      } else if (typeof dateInput === 'object' && '_seconds' in dateInput) {
        dateObj = new Date(dateInput._seconds * 1000);
      } else if (dateInput instanceof Date) {
        dateObj = dateInput;
      } else {
        dateObj = new Date(dateInput);
      }
      if (dateObj && !isNaN(dateObj.getTime())) {
        return dateObj.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      }
      return 'Invalid Format';
    } catch (error) { return 'Error'; }
  };

  // --- API CALLS ---
  const fetchQuizzes = async () => {
    if (!user) return;
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/admin/get-dashboard-data', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
          body: JSON.stringify({ userId: user.uid })
      });
      const data = await res.json();
      if(res.ok) setQuizzes(data.quizzes || []);
    } catch (err) { console.error(err); } 
    finally { setLoading(false); }
  };

  // --- ACTIONS ---
  const handleResetLeaderboard = async () => {
    if(!window.confirm("⚠️ DANGER ZONE\n\nAre you sure you want to reset the ENTIRE leaderboard?\nThis will set everyone's Score to 0.\n\nType 'YES' to confirm.")) return;
    
    setActionLoading(true);
    try {
        const token = await user?.getIdToken();
        const res = await fetch('/api/admin/reset-leaderboard', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ userId: user?.uid })
        });
        if(res.ok) alert("✅ Leaderboard has been reset.");
        else throw new Error("Failed");
    } catch(e) { alert("Error resetting leaderboard."); }
    finally { setActionLoading(false); }
  };

  // 🟢 NEW FUNCTION: Fetch Pending Users
  const handleShowPending = async (quizId: string) => {
    setPendingLoading(true);
    setShowPendingModal(true);
    setPendingUsers([]); 
    
    try {
        const token = await user?.getIdToken();
        const res = await fetch('/api/admin/quiz-ops', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ 
                op: 'GET_PENDING_USERS', 
                userId: user?.uid, 
                quizId: quizId 
            })
        });
        const data = await res.json();
        if (res.ok) {
            setPendingUsers(data.pending || []);
        } else {
            alert("Failed to fetch pending list");
            setShowPendingModal(false);
        }
    } catch (e) {
        console.error(e);
        setShowPendingModal(false);
    } finally {
        setPendingLoading(false);
    }
  };

  // 🟢 NEW FUNCTION: Copy Emails
  const copyPendingEmails = () => {
      const emails = pendingUsers.map(u => u.email).join(', ');
      navigator.clipboard.writeText(emails);
      alert(`Copied ${pendingUsers.length} emails to clipboard!`);
  };

  // 🟢 NEW FUNCTION: Open Mail Client
  const openMailClient = () => {
      const emails = pendingUsers.map(u => u.email).join(',');
      window.open(`mailto:?bcc=${emails}&subject=Reminder: ${selectedQuiz?.title}&body=You have not submitted the quiz yet.`);
  };

  const deleteQuiz = async (id: string) => {
      if (!user) return;
      if(!window.confirm("⚠️ Delete this quiz? This cannot be undone.")) return;
      
      const prev = [...quizzes];
      setQuizzes(quizzes.filter(q => q.id !== id));
      
      try {
          const token = await user.getIdToken();
          await fetch('/api/admin/quiz-ops', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
              body: JSON.stringify({ 
                  op: 'DELETE', 
                  userId: user.uid, 
                  quizId: id 
              })
          });
      } catch (err) { 
          alert("Failed to delete");
          setQuizzes(prev); 
      }
  };

  const handleViewResults = async (quiz: QuizMeta) => {
    if (!user) return;
    setSubmissions([]); setQuizQuestions([]); setLoading(true); setSelectedQuiz(quiz); setView('ANALYTICS');
    try {
      const token = await user.getIdToken();
      
      const [subRes, qRes] = await Promise.all([
          fetch('/api/admin/get-submissions', {
              method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
              body: JSON.stringify({ userId: user.uid, quizId: quiz.id })
          }),
          fetch('/api/admin/quiz-ops', { 
              method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
              body: JSON.stringify({ 
                  op: 'GET_DETAILS', 
                  userId: user.uid, 
                  quizId: quiz.id 
              })
          })
      ]);
      
      const subData = await subRes.json();
      const qData = await qRes.json();
      
      if (subRes.ok) {
        const enriched = (subData.submissions || []).map((sub: any) => ({
          ...sub, email: sub.email || "Missing in DB" 
        }));

        const completedOnly = enriched.filter((sub: any) => sub.status === 'COMPLETED');
        setSubmissions(completedOnly.sort((a: Submission, b: Submission) => b.score - a.score));
      }
      if (qRes.ok) setQuizQuestions(qData.questions || []);
    } catch (e) { console.error(e); }
    finally { setLoading(false); }
  };

  // --- RENDER HELPERS ---
  const renderStatusBadge = (quiz: QuizMeta) => {
    const s = quiz.status;
    let styles = "bg-slate-100 text-slate-500 border-slate-200";
    let label:string = s;

    if (s === 'LIVE') { styles = "bg-green-100 text-green-700 border-green-200"; label = "🟢 LIVE NOW"; }
    else if (s === 'UPCOMING') { styles = "bg-yellow-100 text-yellow-700 border-yellow-200"; label = "⏳ YET TO START"; }
    else if (s === 'EXPIRED' || s === 'CLOSED') { styles = "bg-red-100 text-red-700 border-red-200"; label = "🔴 EXPIRED"; }

    return (
        <div className="flex flex-col gap-1">
            <span className={`px-2 py-1 rounded text-[10px] font-bold border w-fit ${styles}`}>{label}</span>
            <span className="text-[10px] text-slate-400 font-mono">
                {s === 'UPCOMING' ? `Starts: ${formatDate(quiz.visibleAt)}` : `Ends: ${formatDate(quiz.expiryDate)}`}
            </span>
        </div>
    );
  };

  const exportCSV = () => {
    if (!submissions.length) return;
    const headers = ["User Email", "Score", "User ID", "Submitted At"];
    const rows = submissions.map(sub => [sub.email || "N/A", sub.score, sub.userId, `"${formatDate(sub.submittedAt)}"`]);
    const blob = new Blob([[headers.join(","), ...rows.map(e => e.join(","))].join("\n")], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.setAttribute("download", `${selectedQuiz?.title}_Results.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const getStats = () => {
    if (submissions.length === 0) return { avg: 0, max: 0, min: 0, total: 0 };
    const scores = submissions.map(s => s.score);
    const sum = scores.reduce((a, b) => a + b, 0);
    return { avg: (sum / scores.length).toFixed(2) , max: Math.max(...scores), min: Math.min(...scores), total: scores.length };
  };

  const getPerformanceData = () => submissions.map(sub => ({ name: sub.email?.split('@')[0] || 'User', score: sub.score })).slice(0, 20);

  const getDistributionData = () => {
    if (submissions.length === 0 || quizQuestions.length === 0) return [];
    const totalPoints = quizQuestions.reduce((acc, q) => acc + (Number(q.points) || 1), 0);
    const dist = [
      { name: 'Excellent', min: 0.9, count: 0, color: '#22c55e' },
      { name: 'Good', min: 0.7, count: 0, color: '#3b82f6' },
      { name: 'Average', min: 0.5, count: 0, color: '#eab308' },
      { name: 'Poor', min: 0, count: 0, color: '#ef4444' },
    ];
    submissions.forEach(sub => {
      const p = totalPoints > 0 ? sub.score / totalPoints : 0;
      if (p >= 0.9) dist[0].count++; else if (p >= 0.7) dist[1].count++; else if (p >= 0.5) dist[2].count++; else dist[3].count++;
    });
    return dist.filter(d => d.count > 0);
  };

  const calculatePoints = (question: Question, answer: any) => {
    const maxPoints = Number(question.points) || 1;
    if (answer === undefined || answer === null || answer === "") return 0;
    if (question.type === 'MCQ') return Number(answer) === Number(question.correctIndex) ? maxPoints : 0;
    if (question.type === 'FIB') return String(answer).trim().toLowerCase() === String(question.correctAnswer || "").trim().toLowerCase() ? maxPoints : 0;
    if (question.type === 'MATCH') {
        if (!question.matchPairs) return 0;
        return question.matchPairs.every((pair, i) => String(answer[i]).trim() === String(pair.right).trim()) ? maxPoints : 0;
    }
    return 0;
  };

  const renderUserAnswer = (question: Question, answer: any) => {
      if (answer === undefined || answer === null) return <span className="text-slate-400 italic">No Answer</span>;
      if (question.type === 'MCQ') {
          const isCorrect = Number(answer) === Number(question.correctIndex);
          return (
              <div className="text-sm">
                  <span className={`font-bold ${isCorrect ? 'text-green-600' : 'text-red-500'}`}>{question.options?.[Number(answer)] || 'Selected'}</span>
                  {!isCorrect && <span className="text-slate-400 ml-2">(Correct: {question.options?.[question.correctIndex!]})</span>}
              </div>
          );
      }
      if (question.type === 'MATCH') {
          return (
            <div className="grid gap-1 mt-1">
                {question.matchPairs?.map((pair, i) => (
                    <div key={i} className="text-xs flex gap-2">
                        <span className="text-slate-500">{pair.left} →</span>
                        <span className={String(answer[i]).trim() === String(pair.right).trim() ? 'text-green-600 font-bold' : 'text-red-500 font-bold'}>{answer[i] || 'None'}</span>
                    </div>
                ))}
            </div>
          );
      }
      return <span className="text-sm font-mono">{String(answer)}</span>;
  };

  if (loading && !selectedQuiz) return <div className="min-h-screen bg-slate-950 flex items-center justify-center text-purple-400">Loading...</div>;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white font-sans transition-colors duration-500">
      <header className="bg-purple-900 text-white shadow-xl sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-6 py-4 flex justify-between items-center">
            <h1 className="font-bold uppercase text-sm">Faculty Console</h1>
            <div className="flex gap-4">
                <button onClick={() => setShowLeaderboard(true)} className="bg-amber-500 hover:bg-amber-600 text-white px-3 py-1 rounded text-[10px] font-bold shadow-lg transition-all">
                  🏆 RANKINGS
                </button>
                <button onClick={toggleTheme}>{theme === 'dark' ? '☀️' : '🌙'}</button>
                <button onClick={() => signOut(auth).then(() => navigate('/login'))} className="bg-red-500/20 px-3 py-1 rounded text-[10px] font-bold">LOGOUT</button>
            </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 py-8">
        {view === 'LIST' && (
           <>
            <div className="flex justify-between items-end mb-6">
              <h2 className="text-2xl font-bold">Mission Control</h2>
              <button onClick={() => navigate('/admin/create')} className="px-6 py-3 bg-purple-600 hover:bg-purple-700 text-white font-bold rounded-lg">+ Create Quiz</button>
            </div>

            <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm mb-8 flex flex-col md:flex-row gap-6 items-center justify-between">
                <div>
                    <h3 className="text-lg font-bold text-slate-800 dark:text-white mb-1">⚡ Platform Actions</h3>
                    <p className="text-xs text-slate-500">Global controls for user engagement and scores.</p>
                </div>
                <div className="flex gap-4">
                    <button 
                        onClick={handleResetLeaderboard} 
                        disabled={actionLoading}
                        className="px-5 py-2.5 bg-red-50 dark:bg-red-900/10 text-red-600 dark:text-red-400 font-bold rounded-xl border border-red-100 dark:border-red-900/30 hover:bg-red-100 dark:hover:bg-red-900/30 transition disabled:opacity-50"
                    >
                        {actionLoading ? "Processing..." : "💀 Reset Leaderboard"}
                    </button>
                </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl shadow-lg border border-gray-200 dark:border-slate-800 overflow-hidden">
              <table className="w-full text-left">
                <thead className="bg-gray-50 dark:bg-slate-800 text-slate-500 text-xs uppercase font-bold">
                  <tr><th className="p-4">Status</th><th className="p-4">Title</th><th className="p-4 text-center">Qs</th><th className="p-4 text-right">Actions</th></tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-slate-800">
                  {quizzes.map((quiz) => (
                    <tr key={quiz.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="p-4">{renderStatusBadge(quiz)}</td>
                      <td className="p-4 font-bold">{quiz.title}</td>
                      <td className="p-4 text-center font-bold">{quiz.questionsCount || 0}</td>
                      <td className="p-4 flex justify-end gap-3 items-center pt-6">
                        <button onClick={() => handleViewResults(quiz)} className="text-purple-500 font-bold text-xs hover:underline">📊 Results</button>
                        <button onClick={() => navigate(`/admin/edit/${quiz.id}`)} className="text-blue-500 font-bold text-xs hover:underline">✏️ Edit</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
           </>
        )}

        {view === 'ANALYTICS' && selectedQuiz && (
          <div className="animate-fade-in-up">
            <div className="flex justify-between items-center mb-6">
                <div className="flex items-center gap-4">
                    <button onClick={() => setView('LIST')} className="text-sm font-bold text-slate-500 hover:text-purple-500 transition">← Back</button>
                    <h2 className="text-xl font-bold border-l-2 border-slate-300 pl-4">{selectedQuiz.title}</h2>
                </div>
                <div className="flex gap-3">
                    {/* 🟢 UPDATED: OPEN PENDING MODAL */}
                    <button 
                        onClick={() => handleShowPending(selectedQuiz.id)} 
                        className="bg-amber-100 text-amber-800 border border-amber-200 px-4 py-2 rounded text-sm font-bold hover:bg-amber-200 transition mr-3 flex items-center gap-2"
                    >
                        🔔 View Pending
                    </button>
                    <button onClick={exportCSV} className="bg-green-600 text-white px-4 py-2 rounded text-sm font-bold shadow hover:bg-green-500 transition">
                        📥 Export CSV
                    </button>
                </div>
            </div>

            {loading ? <div className="text-center py-20 font-bold">Analyzing Data...</div> : (
              <>
                <div className="grid grid-cols-4 gap-4 mb-8">
                   <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-gray-200 dark:border-slate-800 text-center"><p className="text-xs text-slate-400 font-bold uppercase">Average</p><p className="text-3xl font-black text-purple-500">{getStats().avg}</p></div>
                   <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-gray-200 dark:border-slate-800 text-center"><p className="text-xs text-slate-400 font-bold uppercase">Total</p><p className="text-3xl font-black text-blue-500">{getStats().total}</p></div>
                   <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-gray-200 dark:border-slate-800 text-center"><p className="text-xs text-slate-400 font-bold uppercase">Max</p><p className="text-3xl font-black text-green-500">{getStats().max}</p></div>
                   <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-gray-200 dark:border-slate-800 text-center"><p className="text-xs text-slate-400 font-bold uppercase">Min</p><p className="text-3xl font-black text-red-500">{getStats().min}</p></div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
                    <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-gray-200 dark:border-slate-800 h-80">
                      <h3 className="text-xs font-bold text-slate-400 uppercase mb-4">Distribution</h3>
                      <ResponsiveContainer><PieChart><Pie data={getDistributionData()} cx="50%" cy="50%" innerRadius={60} outerRadius={80} dataKey="count">{getDistributionData().map((e, i) => <Cell key={i} fill={e.color} />)}</Pie><RechartsTooltip contentStyle={{backgroundColor: '#1e293b', border: 'none', borderRadius: '8px', color: '#fff'}} /><Legend /></PieChart></ResponsiveContainer>
                    </div>
                    <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-gray-200 dark:border-slate-800 h-80">
                      <h3 className="text-xs font-bold text-slate-400 uppercase mb-4">Top Performers</h3>
                      <ResponsiveContainer><BarChart data={getPerformanceData()} layout="vertical"><CartesianGrid strokeDasharray="3 3" horizontal={false} opacity={0.1} /><XAxis type="number" hide /><YAxis dataKey="name" type="category" width={80} tick={{fontSize: 10, fill: '#94a3b8'}} axisLine={false} /><RechartsTooltip contentStyle={{backgroundColor: '#1e293b', border: 'none', color: '#fff'}} /><Bar dataKey="score" fill="#8b5cf6" radius={[0, 4, 4, 0]} /></BarChart></ResponsiveContainer>
                    </div>
                </div>

                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-gray-200 dark:border-slate-800 overflow-hidden">
                  <table className="w-full text-left">
                    <thead className="bg-gray-50 dark:bg-slate-800 text-xs uppercase text-slate-500 font-bold">
                      <tr><th className="p-4">Email</th><th className="p-4">Score</th><th className="p-4">Submitted At</th><th className="p-4 text-right">Action</th></tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-slate-800">
                      {submissions.map((sub) => (
                        <tr key={sub.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                          <td className="p-4 font-mono text-sm">{sub.email}</td>
                          <td className="p-4 font-bold">{sub.score}</td>
                          <td className="p-4 text-xs text-slate-400">{formatDate(sub.submittedAt)}</td>
                          <td className="p-4 text-right"><button onClick={() => setSelectedSubmission(sub)} className="text-xs font-bold text-purple-500 hover:underline">View Answers</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}
      </main>

      {selectedSubmission && (
         <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
             <div className="bg-white dark:bg-slate-900 w-full max-w-2xl rounded-2xl p-6 h-[85vh] flex flex-col relative border border-slate-200 dark:border-slate-700">
                <button onClick={() => setSelectedSubmission(null)} className="absolute top-4 right-4 text-slate-400 hover:text-red-500 font-bold text-xl">✕</button>
                <div className="mb-6 border-b border-gray-100 dark:border-slate-800 pb-4">
                    <h2 className="text-xl font-bold">{selectedSubmission.email}</h2>
                    <p className="text-xs text-slate-400">Submitted: {formatDate(selectedSubmission.submittedAt)}</p>
                    <p className="text-3xl font-black text-purple-600 mt-2">{selectedSubmission.score} Points</p>
                </div>
                <div className="overflow-y-auto flex-1 space-y-6 pr-2">
                    {quizQuestions.map((q, idx) => {
                        const answer = (selectedSubmission.answers as any)[idx];
                        const pointsEarned = calculatePoints(q, answer);
                        const maxPoints = Number(q.points) || 1;
                        return (
                            <div key={idx} className="bg-slate-50 dark:bg-slate-800/50 p-5 rounded-xl border border-gray-100 dark:border-slate-800">
                                <div className="flex justify-between items-start mb-2">
                                    <span className="text-[10px] uppercase font-bold bg-slate-200 dark:bg-slate-700 px-2 py-1 rounded text-slate-500 inline-block">Q{idx+1} • {q.type}</span>
                                    <span className={`text-xs font-bold px-2 py-1 rounded border ${pointsEarned === maxPoints ? "bg-green-100 text-green-700 border-green-200 dark:bg-green-900/30 dark:text-green-400 dark:border-green-800" : "bg-red-100 text-red-700 border-red-200 dark:bg-red-900/30 dark:text-red-400 dark:border-red-800"}`}>{pointsEarned} / {maxPoints} Pts</span>
                                </div>
                                <p className="font-bold mb-4 text-sm">{q.text}</p>
                                <div className="pl-4 border-l-2 border-slate-300 dark:border-slate-600">{renderUserAnswer(q, answer)}</div>
                            </div>
                        );
                    })}
                </div>
             </div>
         </div>
      )}

      {/* 🟢 PENDING USERS MODAL */}
      {showPendingModal && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
              <div className="bg-white dark:bg-slate-900 w-full max-w-lg rounded-2xl p-6 border border-slate-200 dark:border-slate-700 shadow-2xl flex flex-col max-h-[80vh]">
                  
                  {/* Header */}
                  <div className="flex justify-between items-center mb-4 border-b border-slate-100 dark:border-slate-800 pb-4">
                      <div>
                          <h3 className="text-lg font-bold">Pending Submissions</h3>
                          <p className="text-xs text-slate-500">
                              {pendingLoading ? "Calculating..." : `${pendingUsers.length} students haven't submitted`}
                          </p>
                      </div>
                      <button onClick={() => setShowPendingModal(false)} className="bg-slate-100 dark:bg-slate-800 p-2 rounded-full hover:bg-slate-200 transition">✕</button>
                  </div>

                  {/* List */}
                  <div className="flex-1 overflow-y-auto bg-slate-50 dark:bg-black/20 rounded-lg p-2 mb-4">
                      {pendingLoading ? (
                          <div className="flex items-center justify-center h-40 text-purple-500 font-bold">Fetching List...</div>
                      ) : pendingUsers.length === 0 ? (
                          <div className="text-center p-8 text-green-600 font-bold">🎉 Everyone has submitted!</div>
                      ) : (
                          <div className="space-y-1">
                              {pendingUsers.map((u, i) => (
                                  <div key={i} className="flex items-center gap-3 p-2 hover:bg-white dark:hover:bg-slate-800 rounded transition text-sm font-mono border border-transparent hover:border-slate-200">
                                      <span className="text-slate-400 text-xs w-6">{i+1}.</span>
                                      <span>{u.email}</span>
                                  </div>
                              ))}
                          </div>
                      )}
                  </div>

                  {/* Actions */}
                  <div className="grid grid-cols-2 gap-3">
                      <button 
                          onClick={copyPendingEmails}
                          disabled={pendingUsers.length === 0 || pendingLoading}
                          className="flex items-center justify-center gap-2 bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 py-3 rounded-xl font-bold hover:bg-slate-300 dark:hover:bg-slate-700 transition disabled:opacity-50"
                      >
                          📋 Copy Emails
                      </button>
                      <button 
                          onClick={openMailClient}
                          disabled={pendingUsers.length === 0 || pendingLoading}
                          className="flex items-center justify-center gap-2 bg-purple-600 text-white py-3 rounded-xl font-bold hover:bg-purple-700 transition disabled:opacity-50"
                      >
                          ✉️ Open Mail
                      </button>
                  </div>
              </div>
          </div>
      )}

      <LeaderboardOverlay isOpen={showLeaderboard} onClose={() => setShowLeaderboard(false)} />
    </div>
  );
}