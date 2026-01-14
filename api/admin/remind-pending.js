const nodemailer = require('nodemailer');
const admin = require('firebase-admin');
const allowCors = require('../utils/cors'); 

const ALLOWED_ADMINS = JSON.parse(process.env.ALLOWED_ADMINS || "[]");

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

const transporter = nodemailer.createTransport({
  host: "mmtp.iitk.ac.in",
  port: 465,
  secure: true, 
  auth: {
    user: process.env.IITK_USERNAME, 
    pass: process.env.IITK_PASSWORD  
  },
  tls: { rejectUnauthorized: false }
});

const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized' });
    const token = authHeader.split('Bearer ')[1];
    const decodedToken = await auth.verifyIdToken(token);
    if (!ALLOWED_ADMINS.includes(decodedToken.email)) return res.status(403).json({ error: 'Unauthorized' });

    const { quizId } = req.body;
    if (!quizId) return res.status(400).json({ error: "Missing quizId" });

    // 1. GET PENDING LIST
    const [usersSnap, submissionsSnap] = await Promise.all([
        db.collection('users').get(),
        db.collection('submissions').where('quizId', '==', quizId).where('status', '==', 'COMPLETED').select('userId').get()
    ]);

    const doneUserIds = new Set();
    submissionsSnap.forEach(doc => doneUserIds.add(doc.data().userId));

    const pendingEmails = [];
    usersSnap.forEach(doc => {
      const user = doc.data();
      if (user.email && !doneUserIds.has(doc.id)) pendingEmails.push(user.email);
    });

    if (pendingEmails.length === 0) return res.status(200).json({ done: true, message: "Everyone has finished! 🎉" });

    // 2. SAFETY BATCH: 70 Emails (Fits in ~3-4s, beating the 10s limit)
    // 210 students / 70 = Exactly 3 batches (Safe for IITK limit)
    const BATCH_SIZE = 70;
    const safeBatch = pendingEmails.slice(0, BATCH_SIZE);
    const remaining = pendingEmails.length - safeBatch.length;

    await transporter.sendMail({
      from: `"Mission Control" <${process.env.IITK_USERNAME}@iitk.ac.in>`,
      bcc: safeBatch, 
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

    // 3. TELL FRONTEND TO CONTINUE
    res.status(200).json({ 
        success: true, 
        sentCount: safeBatch.length, 
        done: remaining === 0, // Frontend looks for this
        remaining
    });

  } catch (error) {
    console.error("Email Error:", error);
    res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);