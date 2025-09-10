import express from "express";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { JWT_SECRET } from '@repo/backend-common';
import { middleware } from "./middleware";
import { CreateUserSchema, SigninSchema, CreateRoomSchema } from "@repo/common"
import { prismaClient } from "@repo/db";
import cors from "cors";

const app = express();
app.use(express.json());
app.use(cors());

app.post("/signup", async (req, res) => {
    const parsedData = CreateUserSchema.safeParse(req.body);
    if (!parsedData.success) {
        console.log(parsedData.error);
        return res.status(400).json({
            message: "Incorrect inputs",
            errors: parsedData.error.issues
        });
    }

    try {
        // Hash the password
        const hashedPassword = await bcrypt.hash(parsedData.data.password, 10);

        const user = await prismaClient.user.create({
            data: {
                email: parsedData.data.username,
                password: hashedPassword,
                name: parsedData.data.name
            }
        });

        res.status(201).json({
            userId: user.id,
            message: "User created successfully"
        });
    } catch (e: any) {
        console.error('Signup error:', e);
        if (e.code === 'P2002') {
            return res.status(409).json({
                message: "User already exists with this email"
            });
        }
        res.status(500).json({
            message: "Internal server error"
        });
    }
});

app.post("/signin", async (req, res) => {
    const parsedData = SigninSchema.safeParse(req.body);
    if (!parsedData.success) {
        return res.status(400).json({
            message: "Incorrect inputs",
            errors: parsedData.error.issues
        });
    }

    try {
        const user = await prismaClient.user.findFirst({
            where: {
                email: parsedData.data.username
            }
        });

        if (!user) {
            return res.status(403).json({
                message: "Invalid credentials"
            });
        }

        // Compare hashed passwords
        const isValidPassword = await bcrypt.compare(parsedData.data.password, user.password);
        if (!isValidPassword) {
            return res.status(403).json({
                message: "Invalid credentials"
            });
        }

        const token = jwt.sign({
            userId: user.id
        }, JWT_SECRET, { expiresIn: '24h' });

        res.json({
            token,
            user: {
                id: user.id,
                name: user.name,
                email: user.email
            }
        });
    } catch (e) {
        console.error('Signin error:', e);
        res.status(500).json({
            message: "Internal server error"
        });
    }
});

app.post("/room", middleware, async (req, res) => {
    const parsedData = CreateRoomSchema.safeParse(req.body);
    if (!parsedData.success) {
        return res.status(400).json({
            message: "Incorrect inputs",
            errors: parsedData.error.issues
        });
    }

    const userId = req.userId!;

    try {
        const room = await prismaClient.room.create({
            data: {
                slug: parsedData.data.name,
                adminId: userId
            }
        });

        res.status(201).json({
            roomId: room.id,
            message: "Room created successfully"
        });
    } catch (e: any) {
        console.error('Create room error:', e);
        if (e.code === 'P2002') {
            return res.status(409).json({
                message: "Room already exists with this name"
            });
        }
        res.status(500).json({
            message: "Internal server error"
        });
    }
});

app.get("/chats/:roomId", async (req, res) => {
    try {
        const roomId = req.params.roomId;
        
        const messages = await prismaClient.chat.findMany({
            where: {
                roomId: roomId
            },
            include: {
                user: {
                    select: {
                        id: true,
                        name: true,
                        email: true
                    }
                }
            },
            orderBy: {
                id: "desc"
            },
            take: 1000
        });

        res.json({
            messages
        });
    } catch (e) {
        console.log(e);
        res.status(500).json({
            messages: []
        });
    }
});

app.get("/room/:slug", async (req, res) => {
    try {
        const slug = req.params.slug;
        const room = await prismaClient.room.findFirst({
            where: {
                slug
            },
            include: {
                admin: {
                    select: {
                        id: true,
                        name: true,
                        email: true
                    }
                }
            }
        });

        if (!room) {
            return res.status(404).json({
                message: "Room not found"
            });
        }

        res.json({
            room
        });
    } catch (e) {
        console.error('Get room error:', e);
        res.status(500).json({
            message: "Internal server error"
        });
    }
});

// Bonus: Add a chat message
app.post("/chats/:roomId", middleware, async (req, res) => {
    try {
        const roomId = req.params.roomId;
        const userId = req.userId!;
        const { message } = req.body;

        if (!message || typeof message !== 'string') {
            return res.status(400).json({
                message: "Message is required"
            });
        }

        const chat = await prismaClient.chat.create({
            data: {
                roomId,
                userId,
                message: message.trim()
            },
            include: {
                user: {
                    select: {
                        id: true,
                        name: true
                    }
                }
            }
        });

        res.status(201).json({
            chat,
            message: "Message sent successfully"
        });
    } catch (e) {
        console.error('Send message error:', e);
        res.status(500).json({
            message: "Internal server error"
        });
    }
});

const PORT = process.env.PORT || 3009;
app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
