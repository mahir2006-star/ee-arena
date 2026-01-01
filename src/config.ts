// 🔒 CENTRAL ADMIN LIST
// Add your email here to test. Add 'imon@iitk.ac.in' for the professor.
export const ADMIN_EMAILS = [
  'imon@iitk.ac.in','mahirj23@iitk.ac.in'
];

export const isAdmin = (email: string | null | undefined): boolean => {
  if (!email) return false;
  return ADMIN_EMAILS.includes(email);
};