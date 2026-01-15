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

const auth = admin.auth(); 

// 🟢 CONFIG: Use your trusted IITK Mail Setup
const transporter = nodemailer.createTransport({
  host: 'smtp.cse.iitk.ac.in',
  port: 587,
  secure: false, // Must be false for port 587 (STARTTLS)
  auth: {
    user: process.env.CSE_USER, // Your CSE username (e.g., mahirjain23)
    pass: process.env.CSE_PASS  // Your CSE password
  },
  tls: {
    rejectUnauthorized: false // Keeps it working if certs are self-signed
  }
});

const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  try {
    // 1. 🔒 SECURITY: Verify Admin
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized' });
    const token = authHeader.split('Bearer ')[1];
    const decodedToken = await auth.verifyIdToken(token);
    if (!ALLOWED_ADMINS.includes(decodedToken.email)) {
        return res.status(403).json({ error: 'Access Denied: Commanders Only' });
    }
    const { quizId } = req.body; 
    if (!quizId) return res.status(400).json({ error: "Missing quizId" });
    const mailingList = 'EE210@iitk.ac.in'; 

    const info = await transporter.sendMail({
        from: "mahirj23@cse.iitk.ac.in",
        to: mailingList, 
        subject: "⚠️ Mission Update: Quiz Active",
        html: `
        <div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #ddd; border-radius: 10px; max-width: 600px; margin: auto;">
            <h2 style="color: #d32f2f; margin-top: 0;">⚠️ Action Required</h2>
            <p>Cadets,</p>
            <p>A new quiz module <strong>(${quizId})</strong> is active in the arena.</p>
            <p><strong>Login now to maintain your streak!</strong></p>
            
            <div style="margin: 25px 0;">
                <a href="https://ee-arena.vercel.app" style="background-color: #000; color: #fff; padding: 12px 24px; text-decoration: none; border-radius: 5px; font-weight: bold; font-size: 16px;">Open Dashboard</a>
            </div>

            <hr style="border: 0; border-top: 1px solid #eee; margin: 20px 0;">
            
            <p style="color: #666; font-size: 12px; font-style: italic;">
                *Note: If you have already completed today's mission, please disregard this broadcast. Your submission has been recorded.*
            </p>
        </div>
        `
    });

    console.log(`✅ Broadcast sent to ${mailingList}: ${info.messageId}`);
    
    return res.status(200).json({ 
        success: true, 
        message: `Reminder Sent to all`,
        id: info.messageId 
    });

  } catch (error) {
    console.error("Broadcast Error:", error);
    res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);