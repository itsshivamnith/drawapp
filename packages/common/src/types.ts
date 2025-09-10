import { z } from 'zod';

export const CreateUserSchema = z.object({
  username: z.string().email('Must be a valid email'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  name: z.string().min(1, 'Name is required')
});

export const SigninSchema = z.object({
  username: z.string().email('Must be a valid email'),
  password: z.string().min(1, 'Password is required')
});

export const CreateRoomSchema = z.object({
  name: z.string().min(1, 'Room name is required').max(50, 'Room name too long')
});
