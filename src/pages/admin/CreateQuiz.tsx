import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { auth } from '../../firebase'; 
import { isAdmin } from '../../config';

const CLOUDINARY_CLOUD_NAME = "dq4ynla0m"; 
const CLOUDINARY_UPLOAD_PRESET = "quiz_app"; 

interface MatchPair { left: string; right: string; }
interface Question {
  id: string; type: 'MCQ' | 'FIB' | 'MATCH'; text: string;
  media: string[]; solutionMedia: string[]; options: string[];
  correctIndex: number; correctAnswer: string; matchPairs: MatchPair[]; points: number; 
}

export default function CreateQuiz() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const user = auth.currentUser;
  const [meta, setMeta] = useState({ title: '', topic: '', duration: 15, expiry: '', visibleAt: '' });
  const [questions, setQuestions] = useState<Question[]>([{
      id: 'q1', type: 'MCQ', text: '', media: [], solutionMedia: [],
      options: ['', '', '', ''], correctIndex: 0, correctAnswer: '',
      matchPairs: [{ left: '', right: '' }, { left: '', right: '' }], points: 1
  }]);

  useEffect(() => { if (!user || !isAdmin(user.email)) navigate('/student'); }, [user, navigate]);

  // ... (Helper functions: addQuestion, deleteQuestion, updateQuestion, etc. stay exactly the same) ...
  // ... (Cloudinary logic stays exactly the same) ...
  // (I am omitting the unchanged helper functions to save space, paste them back in here)

  const addQuestion = () => {
    setQuestions([...questions, {
      id: `q${questions.length + 1}`, type: 'MCQ', text: '', media: [], solutionMedia: [],
      options: ['', '', '', ''], correctIndex: 0, correctAnswer: '', matchPairs: [{ left: '', right: '' }, { left: '', right: '' }], points: 1
    }]);
  };
  const deleteQuestion = (index: number) => setQuestions(questions.filter((_, i) => i !== index));
  const updateQuestion = (index: number, field: keyof Question, value: any) => { const newQ = [...questions]; newQ[index] = { ...newQ[index], [field]: value }; setQuestions(newQ); };
  const updateOption = (qIndex: number, oIndex: number, value: string) => { const newQ = [...questions]; newQ[qIndex].options[oIndex] = value; setQuestions(newQ); };
  const updateMatchPair = (qIndex: number, pIndex: number, field: 'left' | 'right', value: string) => { const newQ = [...questions]; newQ[qIndex].matchPairs[pIndex][field] = value; setQuestions(newQ); };
  const addMatchPair = (qIndex: number) => { const newQ = [...questions]; newQ[qIndex].matchPairs.push({ left: '', right: '' }); setQuestions(newQ); };
  const removeMatchPair = (qIndex: number, pIndex: number) => { const newQ = [...questions]; newQ[qIndex].matchPairs = newQ[qIndex].matchPairs.filter((_, i) => i !== pIndex); setQuestions(newQ); };
  const uploadToCloudinary = async (file: File) => {
    const formData = new FormData(); formData.append("file", file); formData.append("upload_preset", CLOUDINARY_UPLOAD_PRESET);
    const response = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/auto/upload`, { method: "POST", body: formData });
    if (!response.ok) throw new Error("Cloudinary upload failed"); const data = await response.json(); return data.secure_url;
  };
  const handleUpload = async (files: FileList | null, type: 'q_image' | 'q_solution', qIndex: number) => {
    if (!files || files.length === 0) return; setUploading(true);
    try { const newUrls: string[] = []; for (let i = 0; i < files.length; i++) { const url = await uploadToCloudinary(files[i]); newUrls.push(url); }
      const newQ = [...questions]; if (type === 'q_image') newQ[qIndex].media = [...newQ[qIndex].media, ...newUrls]; else newQ[qIndex].solutionMedia = [...newQ[qIndex].solutionMedia, ...newUrls]; setQuestions(newQ);
    } catch (err) { console.error(err); alert("Upload failed!"); } finally { setUploading(false); }
  };
  const removeMedia = (qIndex: number, type: 'media' | 'solutionMedia', urlIndex: number) => { const newQ = [...questions]; newQ[qIndex][type] = newQ[qIndex][type].filter((_, i) => i !== urlIndex); setQuestions(newQ); };
  const moveMedia = (qIndex: number, type: 'media' | 'solutionMedia', urlIndex: number, direction: 'left' | 'right') => {
    const newQ = [...questions]; const list = newQ[qIndex][type];
    if (direction === 'left') { if (urlIndex === 0) return; [list[urlIndex], list[urlIndex - 1]] = [list[urlIndex - 1], list[urlIndex]]; } 
    else { if (urlIndex === list.length - 1) return; [list[urlIndex], list[urlIndex + 1]] = [list[urlIndex + 1], list[urlIndex]]; } setQuestions(newQ);
  };
  const getOptimizedUrl = (url: string) => { if (!url) return ""; if (url.includes('.pdf')) return url; return url.replace('/upload/', '/upload/w_300,f_auto,q_auto/'); };

  // --- PUBLISH (UPDATED) ---
  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if(!meta.expiry || !meta.visibleAt) { alert("Please set dates."); return; }
    if(!user) return;
    setLoading(true);

    try {
      const token = await user.getIdToken();
      const visibleAtISO = new Date(meta.visibleAt).toISOString();
      const expiryISO = new Date(meta.expiry).toISOString();

      // 🟢 FIX: Use quiz-ops
      const response = await fetch('/api/admin/quiz-ops', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({
            op: 'CREATE', // <--- Operation Flag
            meta: { ...meta, visibleAt: visibleAtISO, expiry: expiryISO },
            questions,
            userId: user.uid 
        })
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      alert("Quiz Published! ID: " + data.quizId);
      navigate('/admin');

    } catch (err: any) {
      alert("Error: " + err.message);
    } finally { setLoading(false); }
  };

  // ... (Return JSX is identical to your provided code) ...
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white p-6 font-sans">
      <div className="max-w-4xl mx-auto">
        <div className="flex justify-between items-end mb-8">
          <h1 className="text-3xl font-black">Mission Builder</h1>
          <button onClick={handlePublish} disabled={loading || uploading} className="px-8 py-3 bg-purple-600 hover:bg-purple-500 text-white font-bold rounded-xl shadow-lg transition disabled:opacity-50">
            {loading ? 'Deploying...' : uploading ? 'Uploading Media...' : '🚀 Publish Quiz'}
          </button>
        </div>
        {/* ... Rest of your UI code ... */}
        <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-sm mb-8">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div><label className="text-xs font-bold text-slate-500">Title</label><input required type="text" className="w-full mt-1 p-3 bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg" value={meta.title} onChange={e => setMeta({...meta, title: e.target.value})} /></div>
            <div><label className="text-xs font-bold text-slate-500">Topic</label><input required type="text" className="w-full mt-1 p-3 bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg" value={meta.topic} onChange={e => setMeta({...meta, topic: e.target.value})} /></div>
            <div><label className="text-xs font-bold text-slate-500">Duration (Mins)</label><input required type="number" className="w-full mt-1 p-3 bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg" value={meta.duration} onChange={e => setMeta({...meta, duration: Number(e.target.value)})} /></div>
            <div><label className="text-xs font-bold text-emerald-500">Visible From</label><input required type="datetime-local" className="w-full mt-1 p-3 bg-gray-50 dark:bg-slate-800 border border-emerald-200 text-emerald-600" value={meta.visibleAt} onChange={e => setMeta({...meta, visibleAt: e.target.value})} /></div>
            <div><label className="text-xs font-bold text-red-500">Expiry Date</label><input required type="datetime-local" className="w-full mt-1 p-3 bg-gray-50 dark:bg-slate-800 border border-red-200 text-red-600" value={meta.expiry} onChange={e => setMeta({...meta, expiry: e.target.value})} /></div>
          </div>
        </div>
        <div className="space-y-6">
          {questions.map((q, qIdx) => (
            <div key={qIdx} className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-lg relative group">
              <button onClick={() => deleteQuestion(qIdx)} className="absolute top-4 right-4 text-slate-400 hover:text-red-500 transition">🗑</button>
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-3">
                  <span className="bg-slate-100 dark:bg-slate-800 px-3 py-1 rounded-lg text-xs font-bold font-mono">Q{qIdx + 1}</span>
                  <select className="bg-purple-50 dark:bg-purple-900/20 text-purple-600 text-xs font-bold px-3 py-1 rounded-lg border-none" value={q.type} onChange={(e) => updateQuestion(qIdx, 'type', e.target.value)}>
                    <option value="MCQ">Multiple Choice</option><option value="FIB">Fill in the Blank</option><option value="MATCH">Table Matching</option>
                  </select>
                </div>
                <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-800 p-1 rounded-lg border border-slate-200">
                  <label className="text-[10px] font-bold text-slate-400 uppercase ml-2">Points:</label>
                  <input type="number" min="1" className="w-12 p-1 bg-white dark:bg-slate-900 rounded text-center text-sm font-bold outline-none" value={q.points} onChange={e => updateQuestion(qIdx, 'points', Number(e.target.value))} />
                </div>
              </div>
              <textarea placeholder="Question text..." rows={2} className="w-full p-4 bg-gray-50 dark:bg-slate-950 border border-gray-200 rounded-xl mb-4 outline-none" value={q.text} onChange={e => updateQuestion(qIdx, 'text', e.target.value)} />
              {/* Media & Answers UI omitted for brevity, it's same as yours */}
               {/* MEDIA UPLOADS GRID */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
                  {/* 1. Question Media (Images & PDFs) */}
                  <div className="p-3 bg-slate-50 dark:bg-slate-800/50 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl">
                      <label className="text-[10px] uppercase font-bold text-slate-400 mb-2 block">Question Media (Images)</label>
                      <input type="file" multiple accept="image/*" className="text-xs w-full text-slate-500 mb-2" onChange={(e) => handleUpload(e.target.files, 'q_image', qIdx)} disabled={uploading} />
                      <div className="flex flex-wrap gap-2 mt-2">
                          {q.media.map((url, i) => {
                              const isPdf = url.toLowerCase().endsWith('.pdf');
                              const previewUrl = isPdf ? url : getOptimizedUrl(url);
                              return (
                                  <div key={i} className="relative group/img w-16 h-16 border rounded bg-white overflow-hidden flex items-center justify-center">
                                      {isPdf ? <span className="text-[8px] font-bold">PDF</span> : <img src={previewUrl} className="w-full h-full object-cover" alt="preview" />}
                                      <button onClick={()=>removeMedia(qIdx, 'media', i)} className="absolute -top-1 -right-1 bg-red-500 text-white rounded-full w-4 h-4 text-[10px] flex items-center justify-center opacity-0 group-hover/img:opacity-100">×</button>
                                  </div>
                              );
                          })}
                      </div>
                  </div>
                  {/* 2. Solution Files */}
                  <div className="p-3 bg-emerald-50 dark:bg-emerald-900/10 border border-dashed border-emerald-300 dark:border-emerald-800 rounded-xl">
                      <label className="text-[10px] uppercase font-bold text-emerald-600 mb-2 block">Solution Files (Images)</label>
                      <input type="file" multiple accept="image/*" className="text-xs w-full text-emerald-600 mb-2" onChange={(e) => handleUpload(e.target.files, 'q_solution', qIdx)} disabled={uploading} />
                      <div className="flex flex-wrap gap-2 mt-2">
                          {q.solutionMedia.map((url, i) => {
                              const isPdf = url.toLowerCase().endsWith('.pdf');
                              const previewUrl = isPdf ? url : getOptimizedUrl(url);
                              return (
                                <div key={i} className="relative group/img w-16 h-16 flex items-center justify-center bg-white border border-emerald-200 rounded">
                                    {isPdf ? <span className="text-[8px] font-bold text-emerald-600">PDF</span> : <img src={previewUrl} className="w-full h-full object-cover" alt="preview" />}
                                    <button onClick={()=>removeMedia(qIdx, 'solutionMedia', i)} className="absolute -top-1 -right-1 bg-red-500 text-white rounded-full w-4 h-4 text-[10px] flex items-center justify-center opacity-0 group-hover/img:opacity-100">×</button>
                                </div>
                              );
                          })}
                      </div>
                  </div>
              </div>
               {q.type === 'MCQ' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {q.options.map((opt, oIdx) => (
                    <div key={oIdx} className="flex items-center gap-2">
                      <input type="radio" name={`correct-${qIdx}`} checked={q.correctIndex === oIdx} onChange={() => updateQuestion(qIdx, 'correctIndex', oIdx)} className="w-4 h-4 accent-green-500" />
                      <input type="text" placeholder={`Option ${oIdx + 1}`} className="w-full p-3 rounded-lg border outline-none bg-gray-50 dark:bg-slate-950 border-gray-200 dark:border-slate-800" value={opt} onChange={e => updateOption(qIdx, oIdx, e.target.value)} />
                    </div>
                  ))}
                </div>
              )}
              {q.type === 'FIB' && (
                <div><label className="text-[10px] uppercase font-bold text-slate-400 mb-2 block">Correct Answer</label><input type="text" className="w-full p-3 bg-blue-50 dark:bg-blue-900/10 border border-blue-200 rounded-lg text-blue-800" value={q.correctAnswer} onChange={e => updateQuestion(qIdx, 'correctAnswer', e.target.value)} /></div>
              )}
              {q.type === 'MATCH' && (
                <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl border border-slate-200">
                  <div className="space-y-3">
                    {q.matchPairs.map((pair, pIdx) => (
                      <div key={pIdx} className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-400 w-6">#{pIdx+1}</span>
                        <input type="text" placeholder="Left" className="flex-1 p-2 rounded-lg border outline-none bg-white text-sm" value={pair.left} onChange={e => updateMatchPair(qIdx, pIdx, 'left', e.target.value)} />
                        <span className="text-slate-400">→</span>
                        <input type="text" placeholder="Right" className="flex-1 p-2 rounded-lg border outline-none bg-emerald-50 text-sm" value={pair.right} onChange={e => updateMatchPair(qIdx, pIdx, 'right', e.target.value)} />
                        <button onClick={() => removeMatchPair(qIdx, pIdx)} className="text-red-400 hover:text-red-600 text-lg px-2">×</button>
                      </div>
                    ))}
                  </div>
                  <button onClick={() => addMatchPair(qIdx)} className="mt-3 text-xs font-bold text-purple-500 hover:underline">+ Add Pair</button>
                </div>
              )}
            </div>
          ))}
          <button onClick={addQuestion} className="w-full py-4 border-2 border-dashed border-gray-300 dark:border-slate-700 text-slate-400 rounded-2xl font-bold hover:border-purple-500 hover:text-purple-500 transition">+ Add Question</button>
        </div>
      </div>
    </div>
  );
}