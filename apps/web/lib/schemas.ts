import { z } from 'zod';

export const loginSchema = z.object({
  organization: z.string().trim().min(1, 'Organization is required'),
  email: z.string().trim().email('Enter a valid email'),
  password: z.string().min(1, 'Password is required'),
});

export const contactSchema = z.object({
  first_name: z.string().trim().min(1, 'First name is required').max(100),
  last_name: z.string().trim().min(1, 'Last name is required').max(100),
  email: z.string().trim().email('Enter a valid email').or(z.literal('')),
});

export const activitySchema = z.object({
  type: z.enum(['task', 'call', 'email', 'meeting', 'note']),
  subject: z.string().trim().min(1, 'Subject is required').max(300),
});
