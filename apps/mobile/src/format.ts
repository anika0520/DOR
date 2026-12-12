/** "+916742303000" → "+91 67423 03000"; anything unusual is shown as typed. */
export function formatPhone(phone: string): string {
  const m = phone.replace(/[^\d+]/g, '').match(/^\+91(\d{5})(\d{5})$/);
  return m ? `+91 ${m[1]} ${m[2]}` : phone;
}
