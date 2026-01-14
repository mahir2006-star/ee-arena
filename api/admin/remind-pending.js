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
  service: 'gmail',
  auth: {
    user: process.env.IITK_USERNAME, 
    pass: process.env.IITK_PASSWORD 
  }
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

    // 1. FAST FETCH
    const [usersSnap, submissionsSnap] = await Promise.all([
        db.collection('users').get(),
        db.collection('submissions')
          .where('quizId', '==', quizId)
          .where('status', '==', 'COMPLETED')
          .select('userId')
          .get()
    ]);

    const doneUserIds = new Set();
    submissionsSnap.forEach(doc => doneUserIds.add(doc.data().userId));

    const pendingEmails = [];
    usersSnap.forEach(doc => {
      const user = doc.data();
      if (user.email && !doneUserIds.has(doc.id)) pendingEmails.push(user.email);
    });

    if (pendingEmails.length === 0) return res.status(200).json({ message: "Everyone has finished! 🎉" });

    // 🟢 2. CREATE BATCHES (Internal Loop)
    // We split the pending list into chunks of 90 to satisfy Gmail limits
    const BATCH_SIZE = 90;
    const batches = [];
    for (let i = 0; i < pendingEmails.length; i += BATCH_SIZE) {
        batches.push(pendingEmails.slice(i, i + BATCH_SIZE));
    }

    // 🟢 3. PARALLEL SEND
    // We Map each batch to a promise and await them ALL at once.
    // This executes in ~3 seconds total regardless of batch count.
    const emailPromises = batches.map(batch => 
        transporter.sendMail({
            from: `"Mission Control" <${process.env.IITK_USERNAME}>`,
            bcc: batch, 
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
        })
    );

    // Wait for all chunks to finish
    await Promise.all(emailPromises);

    res.status(200).json({ success: true, count: pendingEmails.length, batches: batches.length });

  } catch (error) {
    console.error("Email Error:", error);
    res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);