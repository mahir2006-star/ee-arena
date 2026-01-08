const nodemailer = require('nodemailer');
const admin = require('firebase-admin');
const allowCors = require('../utils/cors'); // Adjust path if needed

// 🔒 1. DEFINE ALLOWED ADMINS
const ALLOWED_ADMINS = JSON.parse(process.env.ALLOWED_ADMINS || "[]");

// Initialize Firebase Admin
if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    }),
  });
}

const db = admin.firestore();
const auth = admin.auth(); 

// Configure IITK SMTP Transporter
const transporter = nodemailer.createTransport({
  host: "mmtp.iitk.ac.in",
  port: 465,
  secure: true, 
  auth: {
    user: process.env.IITK_USERNAME, 
    pass: process.env.IITK_PASSWORD  
  },
  tls: {
    rejectUnauthorized: false 
  }
});

const handler = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    // 🔒 2. SECURITY CHECK START
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Unauthorized: Missing token' });
    }

    const token = authHeader.split('Bearer ')[1];
    const decodedToken = await auth.verifyIdToken(token);
    const { email } = decodedToken;

    if (!ALLOWED_ADMINS.includes(email)) {
        return res.status(403).json({ error: 'Unauthorized: Admin access required' });
    }
    // 🔒 SECURITY CHECK END

    const { quizId } = req.body;
    if (!quizId) return res.status(400).json({ error: "Missing quizId" });

    // --- LOGIC START ---

    // A. Fetch All Users
    const usersSnap = await db.collection('users').get();
    
    // B. Fetch ONLY COMPLETED Submissions
    // 🟢 CHANGE: Now we filter specifically for 'COMPLETED' status.
    // This ensures that students who are stuck in 'IN_PROGRESS' still get the reminder.
    const submissionsSnap = await db.collection('submissions')
      .where('quizId', '==', quizId)
      .where('status', '==', 'COMPLETED') 
      .select('userId') 
      .get();

    // C. Calculate "Pending" Emails
    const doneUserIds = new Set();
    submissionsSnap.forEach(doc => doneUserIds.add(doc.data().userId));

    const pendingEmails = [];
    usersSnap.forEach(doc => {
      const user = doc.data();
      // If user has email AND is NOT in the Done list
      if (user.email && !doneUserIds.has(doc.id)) {
        pendingEmails.push(user.email);
      }
    });

    if (pendingEmails.length === 0) {
      return res.status(200).json({ message: "Everyone has finished! 🎉" });
    }

    // D. SEND EMAIL IN BATCHES
    const CHUNK_SIZE = 50;
    for (let i = 0; i < pendingEmails.length; i += CHUNK_SIZE) {
        const chunk = pendingEmails.slice(i, i + CHUNK_SIZE);
        
        await transporter.sendMail({
          from: `"Mission Control" <${process.env.IITK_USERNAME}@iitk.ac.in>`,
          bcc: chunk, 
          subject: "⚠️ Mission Incomplete: Quiz Pending",
          html: `
            <div style="font-family: sans-serif; padding: 20px; border: 1px solid #ddd; border-radius: 10px;">
              <h2 style="color: #d32f2f;">⚠️ Action Required</h2>
              <p>Cadet,</p>
              <p>You have not completed the active quiz yet.</p>
              <p><strong>Login now to maintain your streak!</strong></p>
              <br>
              <a href="https://ee-arena.vercel.app" style="background-color: #000; color: #fff; padding: 10px 20px; text-decoration: none; border-radius: 5px;">Open Dashboard</a>
            </div>
          `
        });
    }

    // --- LOGIC END ---

    res.status(200).json({ success: true, count: pendingEmails.length });

  } catch (error) {
    console.error("Email Error:", error);
    if (error.code === 'auth/id-token-expired') {
        return res.status(401).json({ error: 'Token expired' });
    }
    res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);