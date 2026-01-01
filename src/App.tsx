import React from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import Home from './pages/Home';
import Login from './pages/Login';
import VerifyEmail from './pages/VerifyEmail';
import StudentDashboard from './pages/StudentDashboard';
import ForgotPassword from './pages/ForgotPassword';
import QuizPage from './pages/QuizPage';
import AdminDashboard from './pages/admin/AdminDashboard';
import CreateQuiz from './pages/admin/CreateQuiz';
import EditQuiz from './pages/admin/EditQuiz';
function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/login" element={<Login />} />
        <Route path="/verify-email" element={<VerifyEmail />} /> {/* NEW ROUTE */}
        <Route path="/student" element={<StudentDashboard />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/quiz/:quizId" element={<QuizPage />} />
        <Route path="/admin" element={<AdminDashboard />} />
        <Route path="/admin/create" element={<CreateQuiz />} />
        <Route path="/admin/edit/:quizId" element={<EditQuiz />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;