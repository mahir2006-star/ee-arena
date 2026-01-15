const admin = require('firebase-admin');
const nodemailer = require('nodemailer');
const allowCors = require('./utils/cors');

// 1. Initialize Firebase Admin
if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY 
        ? process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n') 
        : undefined,
    }),
  });
}

const db = admin.firestore();

// 🟢 CONFIG: IITK Internal SMTP Server (mmtp.iitk.ac.in)
const transporter = nodemailer.createTransport({
  host: 'mmtp.iitk.ac.in', 
  port: 465,               
  secure: true,            
  auth: {
    // If env var is 'mahirj23@iitk.ac.in', this becomes 'mahirj23'
    user: 'mahirj23', 
    pass: 'Mahir2006!' // Loaded from Vercel Env Vars
  },
  tls: {
    rejectUnauthorized: false 
  }
});

const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  const { op, email, password } = req.body;

  try {
    // ==========================================
    // CASE 1: REGISTER NEW USER
    // ==========================================
    if (op === 'REGISTER') {
        // Validation
        if (!email || !email.endsWith('@iitk.ac.in')) {
            return res.status(403).json({ error: 'Access Denied: @iitk.ac.in email required.' });
        }
        
        const strongPasswordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*[^a-zA-Z0-9]).{6,}$/;
        if (!password || !strongPasswordRegex.test(password)) {
            return res.status(400).json({ error: 'Password weak! (1 Upper, 1 Lower, 1 Special)' });
        }

        // Create Auth User
        const userRecord = await admin.auth().createUser({
            email: email,
            password: password,
            emailVerified: false,
            disabled: false,
        });

        // Create DB Profile
        await db.collection('users').doc(userRecord.uid).set({
            uid: userRecord.uid,
            email: email,
            totalPoints: 0,
            currentStreak: 0,
            maxStreak: 0,       
            archivedStreak: 0, 
            streakShields: 3,    
            lastActiveDate: new Date().toISOString(),
            createdAt: new Date().toISOString()
        });

        // Send Email
        try {
            const link = await admin.auth().generateEmailVerificationLink(email, {
                url: 'https://ee-arena.vercel.app' 
            });

            await transporter.sendMail({
                from: `"EE Arena Admin" <${process.env.IITK_USERNAME}>`,
                to: email,
                subject: "Verify your EE Arena Account",
                html: `
                <div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
                    <h2 style="color: #0070f3;">Welcome to EE Arena! ⚡</h2>
                    <p>Click the button below to verify your IITK email address:</p>
                    <br>
                    <a href="${link}" style="background-color: #0070f3; color: white; padding: 12px 24px; text-decoration: none; border-radius: 5px; font-weight: bold;">Verify Email</a>
                </div>
                `
            });
            console.log(`✅ REGISTER: Email sent to ${email}`);
        } catch (mailError) {
            console.error("⚠️ REGISTER Email Failed:", mailError);
        }

        return res.status(200).json({ message: 'Success', uid: userRecord.uid });
    }

    // ==========================================
    // CASE 2: RESET PASSWORD
    // ==========================================
    else if (op === 'RESET_PASSWORD') {
        if (!email || !email.endsWith('@iitk.ac.in')) {
            return res.status(403).json({ error: 'Access Denied: @iitk.ac.in email required.' });
        }

        try {
            const link = await admin.auth().generatePasswordResetLink(email, {
                url: 'https://ee-arena.vercel.app/login' 
            });

            await transporter.sendMail({
                from: `"EE Arena Security" <${process.env.IITK_USERNAME}>`,
                to: email,
                subject: "Reset your EE Arena Password",
                html: `
                <div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
                    <h2 style="color: #0070f3;">Password Reset 🔐</h2>
                    <a href="${link}">Reset Password</a>
                </div>
                `
            });
            return res.status(200).json({ success: true, message: 'Recovery email sent.' });
        } catch (err) {
            if (err.code === 'auth/user-not-found') return res.status(404).json({ error: 'User not found.' });
            throw err;
        }
    }

    // ==========================================
    // CASE 3: RESEND VERIFICATION (Protected)
    // ==========================================
    else if (op === 'RESEND_VERIFICATION') {
        // 1. Verify User Session (Must be logged in to ask for resend)
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ error: 'Unauthorized: Missing Token' });
        }
        
        const token = authHeader.split('Bearer ')[1];
        const decodedToken = await admin.auth().verifyIdToken(token);
        const userEmail = decodedToken.email;

        if (decodedToken.email_verified) {
            return res.status(400).json({ message: 'Email is already verified.' });
        }

        // 2. Generate Link
        const link = await admin.auth().generateEmailVerificationLink(userEmail, {
            url: 'https://ee-arena.vercel.app' 
        });

        // 3. Send Email
        await transporter.sendMail({
            from: `"EE Arena Admin" <${process.env.IITK_USERNAME}>`,
            to: userEmail,
            subject: "Verify your EE Arena Account (Resend)",
            html: `
            <div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
                <h2 style="color: #0070f3;">Verify your Email ⚡</h2>
                <p>You requested a new verification link.</p>
                <br>
                <a href="${link}" style="background-color: #0070f3; color: white; padding: 12px 24px; text-decoration: none; border-radius: 5px; font-weight: bold;">Verify Email</a>
            </div>
            `
        });
        
        console.log(`✅ RESEND: Email sent to ${userEmail}`);
        return res.status(200).json({ success: true, message: 'Verification email resent.' });
    }

    else {
        return res.status(400).json({ error: "Invalid Operation (op)" });
    }

  } catch (error) {
    console.error(`Error in ${op}:`, error);
    if (error.code === 'auth/email-already-exists') return res.status(409).json({ error: 'Email already registered.' });
    return res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);