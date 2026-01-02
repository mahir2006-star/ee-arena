import React, { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { auth } from '../../firebase'; 
import { isAdmin } from '../../config';

// --- CONFIGURATION ---
const CLOUDINARY_CLOUD_NAME = "dq4ynla0m"; 
const CLOUDINARY_UPLOAD_PRESET = "quiz_app"; 

// --- INTERFACES ---
interface MatchPair {
  left: string;
  right: string;
}

interface Question {
  id: string;
  type: 'MCQ' | 'FIB' | 'MATCH';
  text: string;
  media: string[];         
  solutionMedia: string[]; 
  options: string[];
  correctIndex: number;
  correctAnswer: string;
  matchPairs: MatchPair[];
  points: number; 
}

export default function EditQuiz() {
  const navigate = useNavigate();
  const { quizId } = useParams();
  const user = auth.currentUser;

  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [uploading, setUploading] = useState(false);
  
  // Data State
  const [meta, setMeta] = useState({ 
    title: '', topic: '', duration: 15, visibleAt: '', expiry: '' 
  });
  const [questions, setQuestions] = useState<Question[]>([]);

  // 1. AUTH CHECK & LOAD DATA (VIA API)
  useEffect(() => {
    if (!user || !isAdmin(user.email)) {
        navigate('/student');
        return;
    }

    if (!quizId) {
        navigate('/admin');
        return;
    }

    const loadData = async () => {
       try {
          const token = await user.getIdToken();

          const res = await fetch('/api/admin/get-quiz-details', {
             method: 'POST',
             headers: {
                 'Content-Type': 'application/json',
                 'Authorization': `Bearer ${token}`
             },
             body: JSON.stringify({ userId: user.uid, quizId })
          });

          if (!res.ok) {
             const err = await res.json();
             throw new Error(err.error || "Failed to load quiz");
          }

          const data = await res.json();

          const formatTime = (ts: any) => {
             if (!ts) return '';
             if (typeof ts === 'string') return ts.substring(0, 16); 
             
             const seconds = ts._seconds || ts.seconds;
             if (seconds) {
                 const date = new Date(seconds * 1000);
                 const offset = date.getTimezoneOffset() * 60000;
                 return new Date(date.getTime() - offset).toISOString().slice(0, 16);
             }
             return '';
          };

          setMeta({
             title: data.meta.title,
             topic: data.meta.topic,
             duration: data.meta.duration,
             visibleAt: formatTime(data.meta.visibleAt),
             expiry: formatTime(data.meta.expiryDate)
          });

          const loadedQuestions = data.questions.map((q: any) => ({
             ...q,
             options: q.options || ['', '', '', ''],
             media: q.media || [],
             solutionMedia: q.solutionMedia || [],
             matchPairs: q.matchPairs || [],
             points: Number(q.points) || 1
          }));

          setQuestions(loadedQuestions);
          setLoading(false);

       } catch(e: any) { 
          console.error(e);
          alert("Error loading quiz: " + e.message); 
          navigate('/admin'); 
       }
    };
    loadData();
  }, [quizId, user, navigate]);

  // --- UPDATERS ---
  const updateQuestion = (index: number, field: keyof Question, value: any) => {
    const newQ = [...questions];
    newQ[index] = { ...newQ[index], [field]: value };
    setQuestions(newQ);
  };
  
  const updateOption = (qIndex: number, oIndex: number, val: string) => {
    const newQ = [...questions];
    newQ[qIndex].options[oIndex] = val;
    setQuestions(newQ);
  };

  const updateMatchPair = (qIndex: number, pIndex: number, field: 'left' | 'right', value: string) => {
    const newQ = [...questions];
    newQ[qIndex].matchPairs[pIndex][field] = value;
    setQuestions(newQ);
  };

  const addMatchPair = (qIndex: number) => {
    const newQ = [...questions];
    newQ[qIndex].matchPairs.push({ left: '', right: '' });
    setQuestions(newQ);
  };

  // --- CLOUDINARY UPLOAD ---
  const uploadToCloudinary = async (file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("upload_preset", CLOUDINARY_UPLOAD_PRESET);
    
    const response = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/auto/upload`, {
      method: "POST",
      body: formData,
    });

    if (!response.ok) throw new Error("Cloudinary upload failed");
    const data = await response.json();
    return data.secure_url;
  };

  const handleUpload = async (files: FileList | null, type: 'q_image' | 'q_solution', qIndex: number) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    
    try {
      const newUrls: string[] = [];
      for (let i = 0; i < files.length; i++) {
        const url = await uploadToCloudinary(files[i]);
        newUrls.push(url);
      }

      const newQ = [...questions];
      if (type === 'q_image') {
        newQ[qIndex].media = [...newQ[qIndex].media, ...newUrls];
      } else {
        newQ[qIndex].solutionMedia = [...newQ[qIndex].solutionMedia, ...newUrls]; 
      }
      setQuestions(newQ);

    } catch (err) {
      console.error(err);
      alert("Upload failed! Check Cloudinary settings.");
    } finally {
      setUploading(false);
    }
  };

  const removeMedia = (qIndex: number, type: 'q_image' | 'q_solution', urlIndex: number) => {
    const newQ = [...questions];
    if (type === 'q_image') {
      newQ[qIndex].media = newQ[qIndex].media.filter((_, i) => i !== urlIndex);
    } else {
      newQ[qIndex].solutionMedia = newQ[qIndex].solutionMedia.filter((_, i) => i !== urlIndex);
    }
    setQuestions(newQ);
  };

  // ✅ HELPER: Optimize Images for Preview
  // This makes the Edit Page load fast and saves bandwidth
  const getOptimizedUrl = (url: string) => {
    if (!url) return "";
    if (url.includes('.pdf')) return url; // Don't touch PDFs
    
    // Resize to thumbnail size (w_300) for the edit view
    return url.replace('/upload/', '/upload/w_300,f_auto,q_auto/');
  };

  // --- SAVE & REGRADE ---
  const handleSave = async (shouldRegrade: boolean) => {
    if (!quizId || !user) return;
    if(!meta.expiry || !meta.visibleAt) { alert("Please ensure dates are valid."); return; }
    
    setProcessing(true);

    try {
      const token = await user.getIdToken();

      const visibleAtISO = new Date(meta.visibleAt).toISOString();
      const expiryISO = new Date(meta.expiry).toISOString();

      const metaPayload = {
          ...meta,
          visibleAt: visibleAtISO,
          expiry: expiryISO
      };

      const cleanedQuestions = questions.map(q => {
          if (q.type === 'MATCH') {
              return {
                  ...q,
                  matchPairs: q.matchPairs.filter(p => p.left.trim() !== '' || p.right.trim() !== '')
              };
          }
          return q;
      });

      const res = await fetch('/api/admin/edit-quiz', {
          method: 'POST',
          headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({
              userId: user.uid,
              quizId,
              meta: metaPayload,
              questions: cleanedQuestions,
              shouldRegrade
          })
      });

      const data = await res.json();
      
      if(res.ok) {
          alert(shouldRegrade ? "Saved & Scores Recalculated!" : "Changes Saved Successfully!");
          navigate('/admin');
      } else {
          throw new Error(data.error || "Update failed");
      }

    } catch (err: any) {
      console.error(err);
      alert("Save failed: " + err.message);
    } finally {
      setProcessing(false);
    }
  };

  // ✅ SKELETON LOADER
  if (loading) return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 p-6 font-sans">
        <div className="max-w-4xl mx-auto space-y-8">
            <div className="flex justify-between">
                <div className="h-8 w-48 bg-slate-200 dark:bg-slate-800 rounded-lg animate-pulse"></div>
                <div className="h-8 w-24 bg-slate-200 dark:bg-slate-800 rounded-lg animate-pulse"></div>
            </div>
            <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-sm h-64 animate-pulse">
                <div className="grid grid-cols-2 gap-6 h-full">
                    <div className="bg-slate-100 dark:bg-slate-800 rounded-lg h-12"></div>
                    <div className="bg-slate-100 dark:bg-slate-800 rounded-lg h-12"></div>
                    <div className="bg-slate-100 dark:bg-slate-800 rounded-lg h-12"></div>
                    <div className="bg-slate-100 dark:bg-slate-800 rounded-lg h-12"></div>
                </div>
            </div>
            <div className="space-y-6">
                {[1, 2, 3].map(i => (
                    <div key={i} className="bg-white dark:bg-slate-900 h-48 rounded-2xl border border-gray-200 dark:border-slate-800 animate-pulse"></div>
                ))}
            </div>
        </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white p-6 font-sans">
      <div className="max-w-4xl mx-auto">
        <div className="flex justify-between items-center mb-6">
           <h1 className="text-3xl font-black">Edit & Regrade</h1>
           <button onClick={() => navigate('/admin')} className="text-slate-500 font-bold hover:underline">Cancel</button>
        </div>
        
        {/* SAFETY BANNER */}
        <div className="bg-blue-100 dark:bg-blue-900/30 border-l-4 border-blue-500 text-blue-800 dark:text-blue-200 p-4 mb-6 rounded-r">
          <p className="font-bold flex items-center gap-2">
            🛡️ Safe Edit Mode
          </p>
          <p className="text-sm mt-1 opacity-90">
              Adding or deleting questions is <b>disabled</b> to preserve student submission integrity. 
              You can edit text, fix answers, change point values, upload new media, and extend deadlines.
          </p>
        </div>

        {/* METADATA FORM */}
        <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-sm mb-8">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div><label className="text-xs font-bold text-slate-500">Title</label><input required type="text" className="w-full mt-1 p-3 bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg" value={meta.title} onChange={e => setMeta({...meta, title: e.target.value})} /></div>
            <div><label className="text-xs font-bold text-slate-500">Topic</label><input required type="text" className="w-full mt-1 p-3 bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg" value={meta.topic} onChange={e => setMeta({...meta, topic: e.target.value})} /></div>
            <div><label className="text-xs font-bold text-slate-500">Duration (Mins)</label><input required type="number" className="w-full mt-1 p-3 bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg" value={meta.duration} onChange={e => setMeta({...meta, duration: Number(e.target.value)})} /></div>
            
            <div>
              <label className="text-xs font-bold text-emerald-500">Visible From (Start)</label>
              <input required type="datetime-local" className="w-full mt-1 p-3 bg-gray-50 dark:bg-slate-800 border border-emerald-200 dark:border-emerald-900/30 rounded-lg text-emerald-600 dark:text-emerald-400" value={meta.visibleAt} onChange={e => setMeta({...meta, visibleAt: e.target.value})} />
            </div>

            <div>
                <label className="text-xs font-bold text-red-500">Expiry Date</label>
                <input required type="datetime-local" className="w-full mt-1 p-3 bg-gray-50 dark:bg-slate-800 border border-red-200 dark:border-red-900/30 rounded-lg text-red-600 dark:text-red-400" value={meta.expiry} onChange={e => setMeta({...meta, expiry: e.target.value})} />
            </div>
          </div>
        </div>

        {/* QUESTIONS LIST */}
        <div className="space-y-6 mb-24">
          {questions.map((q, qIdx) => (
            <div key={q.id} className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-lg relative group">
              
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-3">
                  <span className="bg-slate-100 dark:bg-slate-800 px-3 py-1 rounded-lg text-xs font-bold font-mono">Q{qIdx + 1}</span>
                  <select 
                    className="bg-purple-50 dark:bg-purple-900/20 text-purple-600 dark:text-purple-400 text-xs font-bold px-3 py-1 rounded-lg border-none outline-none cursor-pointer" 
                    value={q.type} 
                    onChange={(e) => updateQuestion(qIdx, 'type', e.target.value)}
                  >
                    <option value="MCQ">Multiple Choice</option>
                    <option value="FIB">Fill in the Blank</option>
                    <option value="MATCH">Table Matching</option>
                  </select>
                </div>
                <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-800 p-1 rounded-lg border border-slate-200 dark:border-slate-700">
                  <label className="text-[10px] font-bold text-slate-400 uppercase ml-2">Points:</label>
                  <input type="number" min="1" className="w-12 p-1 bg-white dark:bg-slate-900 rounded text-center text-sm font-bold outline-none" value={q.points} onChange={e => updateQuestion(qIdx, 'points', Number(e.target.value))} />
                </div>
              </div>

              <textarea placeholder="Question text..." rows={2} className="w-full p-4 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-xl mb-4 outline-none" value={q.text} onChange={e => updateQuestion(qIdx, 'text', e.target.value)} />

              {/* MEDIA UPLOADS GRID */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
                  
                  {/* Question Images */}
                  <div className="p-3 bg-slate-50 dark:bg-slate-800/50 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl">
                    <label className="text-[10px] uppercase font-bold text-slate-400 mb-2 block">Question Media</label>
                    <input type="file" multiple accept="image/*,application/pdf" className="text-xs w-full text-slate-500 mb-2" onChange={(e) => handleUpload(e.target.files, 'q_image', qIdx)} disabled={uploading} />
                    <div className="flex flex-wrap gap-2 mt-2">
                        {q.media.map((url, i) => {
                            const isPdf = url.toLowerCase().endsWith('.pdf');
                            // ✅ OPTIMIZATION APPLIED HERE
                            const previewUrl = isPdf ? url : getOptimizedUrl(url);
                            return (
                                <div key={i} className="relative group/img w-16 h-16 border rounded bg-white overflow-hidden flex items-center justify-center">
                                    {isPdf ? <span className="text-[8px] font-bold">PDF</span> : <img src={previewUrl} className="w-full h-full object-cover" alt="prev"/>}
                                    <button onClick={()=>removeMedia(qIdx, 'q_image', i)} className="absolute -top-1 -right-1 bg-red-500 text-white rounded-full w-4 h-4 text-[10px] flex items-center justify-center opacity-0 group-hover/img:opacity-100">×</button>
                                </div>
                            );
                        })}
                    </div>
                </div>

                {/* Solution Images */}
                <div className="p-3 bg-emerald-50 dark:bg-emerald-900/10 border border-dashed border-emerald-300 dark:border-emerald-800 rounded-xl">
                    <label className="text-[10px] uppercase font-bold text-emerald-600 mb-2 block">Solution Files</label>
                    <input type="file" multiple accept="image/*,application/pdf" className="text-xs w-full text-emerald-600 mb-2" onChange={(e) => handleUpload(e.target.files, 'q_solution', qIdx)} disabled={uploading} />
                    <div className="flex flex-wrap gap-2 mt-2">
                        {q.solutionMedia.map((url, i) => (
                            <div key={i} className="relative group/img w-16 h-16 flex items-center justify-center bg-white border border-emerald-200 rounded">
                                <span className="text-[8px] font-bold text-emerald-600">FILE {i+1}</span>
                                <button onClick={()=>removeMedia(qIdx, 'q_solution', i)} className="absolute -top-1 -right-1 bg-red-500 text-white rounded-full w-4 h-4 text-[10px] flex items-center justify-center opacity-0 group-hover/img:opacity-100">×</button>
                            </div>
                        ))}
                    </div>
                </div>
              </div>

              {/* ANSWER INPUTS */}
              {q.type === 'MCQ' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {q.options.map((opt, oIdx) => (
                    <div key={oIdx} className="flex items-center gap-2">
                      <input type="radio" name={`correct-${q.id}`} checked={q.correctIndex === oIdx} onChange={() => updateQuestion(qIdx, 'correctIndex', oIdx)} className="w-4 h-4 accent-green-500" />
                      <input type="text" className="w-full p-3 rounded-lg border outline-none bg-gray-50 dark:bg-slate-950 border-gray-200 dark:border-slate-800" value={opt} onChange={e => updateOption(qIdx, oIdx, e.target.value)} />
                    </div>
                  ))}
                </div>
              )}

              {q.type === 'FIB' && (
                <div>
                   <label className="text-[10px] uppercase font-bold text-slate-400 mb-2 block">Correct Answer</label>
                   <input type="text" className="w-full p-3 bg-blue-50 dark:bg-blue-900/10 border border-blue-200 dark:border-blue-900/30 rounded-lg font-bold text-blue-800 dark:text-blue-300" value={q.correctAnswer} onChange={e => updateQuestion(qIdx, 'correctAnswer', e.target.value)} />
                </div>
              )}

              {q.type === 'MATCH' && (
                <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl border border-slate-200 dark:border-slate-700">
                  <div className="space-y-3">
                    {q.matchPairs.map((pair, pIdx) => (
                      <div key={pIdx} className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-400 w-6">#{pIdx+1}</span>
                        <input type="text" placeholder="Left" className="flex-1 p-2 rounded-lg border outline-none bg-white dark:bg-slate-900 border-gray-200 dark:border-slate-800 text-sm" value={pair.left} onChange={e => updateMatchPair(qIdx, pIdx, 'left', e.target.value)} />
                        <span className="text-slate-400">→</span>
                        <input type="text" placeholder="Right" className="flex-1 p-2 rounded-lg border outline-none bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800 text-sm" value={pair.right} onChange={e => updateMatchPair(qIdx, pIdx, 'right', e.target.value)} />
                        {/* ❌ REMOVED DELETE BUTTON HERE */}
                      </div>
                    ))}
                  </div>
                  {/* Optional: Add pair button is kept in case they want to add more, but delete is gone */}
                  <button onClick={() => addMatchPair(qIdx)} className="mt-3 text-xs font-bold text-purple-500 hover:underline">+ Add Pair</button>
                </div>
              )}

            </div>
          ))}
        </div>

        {/* FOOTER ACTIONS */}
        <div className="sticky bottom-6 flex gap-4 bg-white/90 dark:bg-slate-900/90 backdrop-blur p-4 rounded-xl border border-gray-200 dark:border-slate-800 shadow-2xl z-20">
           <button 
             disabled={processing || uploading}
             onClick={() => handleSave(false)}
             className="flex-1 py-4 bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-white font-bold rounded-xl transition"
           >
             Save Changes Only
           </button>
           
           <button 
             disabled={processing || uploading}
             onClick={() => {
                if(window.confirm("CONFIRM REGRADE:\n\nThis will re-check every student submission against these new correct answers/points.\n\nAre you sure?")) {
                  handleSave(true);
                }
             }}
             className="flex-1 py-4 bg-gradient-to-r from-orange-500 to-red-600 hover:from-orange-600 hover:to-red-700 text-white font-bold rounded-xl shadow-lg transition flex justify-center items-center gap-2 disabled:opacity-50"
           >
             {processing ? (
               <span className="animate-pulse">Processing...</span>
             ) : (
               <>
                 <span>⚡ Save & REGRADE All</span>
               </>
             )}
           </button>
        </div>

      </div>
    </div>
  );
}