import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'WorkHourTrack | Employee Attendance & Time Reporting',
  description: 'Corporate employee attendance, working hours tracking, and privacy-respecting productivity reporting.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#f8fafc] text-[#0f172a] antialiased">
        {children}
      </body>
    </html>
  );
}
