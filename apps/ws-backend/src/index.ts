import { WebSocket, WebSocketServer } from 'ws';
import jwt, { JwtPayload } from "jsonwebtoken";
import { JWT_SECRET } from '@repo/backend-common';
import { prismaClient } from "@repo/db";

const wss = new WebSocketServer({ port: 8080 });

interface User {
  ws: WebSocket;
  rooms: string[];
  userId: string;
  userName?: string;
}

const users: User[] = [];

// Enhanced user verification with better typing
function checkUser(token: string): string | null {
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as JwtPayload;

    if (typeof decoded === "string" || !decoded || !decoded.userId) {
      return null;
    }

    return decoded.userId;
  } catch (e) {
    console.error('Token verification failed:', e);
    return null;
  }
}

// Helper function to find user by WebSocket
function findUserByWs(ws: WebSocket): User | undefined {
  return users.find(user => user.ws === ws);
}

// Helper function to broadcast to room members
function broadcastToRoom(roomId: string, message: any, senderWs?: WebSocket) {
  const messageStr = JSON.stringify(message);
  
  users.forEach(user => {
    if (user.rooms.includes(roomId) && user.ws !== senderWs && user.ws.readyState === WebSocket.OPEN) {
      user.ws.send(messageStr);
    }
  });
}

wss.on('connection', async function connection(ws, request) {
  console.log('New WebSocket connection attempt');
  
  const url = request.url;
  if (!url) {
    console.log('No URL provided');
    ws.close();
    return;
  }

  const queryParams = new URLSearchParams(url.split('?')[1] || '');
  const token = queryParams.get('token') || "";
  const userId = checkUser(token);

  if (!userId) {
    console.log('Invalid token, closing connection');
    ws.close(1008, 'Invalid token');
    return;
  }

  // Get user info from database
  let userName = 'Anonymous';
  try {
    const user = await prismaClient.user.findUnique({
      where: { id: userId },
      select: { name: true, email: true }
    });
    userName = user?.name || 'Anonymous';
  } catch (error) {
    console.error('Failed to fetch user info:', error);
  }

  // Add user to active users list
  const newUser: User = {
    userId,
    userName,
    rooms: [],
    ws
  };
  users.push(newUser);

  console.log(`User ${userName} (${userId}) connected`);

  // Send connection confirmation
  ws.send(JSON.stringify({
    type: 'connection_ack',
    message: 'Connected successfully',
    userId,
    userName
  }));

  ws.on('message', async function message(data) {
    let parsedData;
    
    try {
      if (typeof data !== "string") {
        parsedData = JSON.parse(data.toString());
      } else {
        parsedData = JSON.parse(data);
      }
    } catch (error) {
      console.error('Failed to parse message:', error);
      ws.send(JSON.stringify({
        type: 'error',
        message: 'Invalid message format'
      }));
      return;
    }

    console.log('Message received:', parsedData);
    const user = findUserByWs(ws);
    
    if (!user) {
      console.error('User not found for WebSocket');
      return;
    }

    // Handle join room (matching your HTTP API structure)
    if (parsedData.type === "join_room") {
      const roomId = parsedData.roomId;
      
      if (!roomId) {
        ws.send(JSON.stringify({
          type: 'error',
          message: 'Room ID is required'
        }));
        return;
      }

      try {
        // Check if room exists using the same query as HTTP API
        const room = await prismaClient.room.findUnique({
          where: { id: roomId },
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
          ws.send(JSON.stringify({
            type: 'error',
            message: 'Room not found'
          }));
          return;
        }

        // Add user to room if not already in it
        if (!user.rooms.includes(roomId)) {
          user.rooms.push(roomId);
          
          // Notify user they joined
          ws.send(JSON.stringify({
            type: 'room_joined',
            roomId,
            roomSlug: room.slug,
            roomAdmin: room.admin,
            message: `Joined room: ${room.slug}`
          }));

          // Notify others in the room
          broadcastToRoom(roomId, {
            type: 'user_joined',
            userId: user.userId,
            userName: user.userName,
            roomId,
            message: `${user.userName} joined the room`
          }, ws);

          console.log(`User ${user.userName} joined room ${room.slug} (${roomId})`);
        }
      } catch (error) {
        console.error('Error joining room:', error);
        ws.send(JSON.stringify({
          type: 'error',
          message: 'Failed to join room'
        }));
      }
    }

    // Handle leave room
    else if (parsedData.type === "leave_room") {
      const roomId = parsedData.roomId;
      
      if (!roomId) {
        ws.send(JSON.stringify({
          type: 'error',
          message: 'Room ID is required'
        }));
        return;
      }

      // Remove user from room
      user.rooms = user.rooms.filter(id => id !== roomId);
      
      // Notify user they left
      ws.send(JSON.stringify({
        type: 'room_left',
        roomId,
        message: 'Left room successfully'
      }));

      // Notify others in the room
      broadcastToRoom(roomId, {
        type: 'user_left',
        userId: user.userId,
        userName: user.userName,
        roomId,
        message: `${user.userName} left the room`
      }, ws);

      console.log(`User ${user.userName} left room ${roomId}`);
    }

    // Handle chat message (matching your HTTP chat structure)
    else if (parsedData.type === "chat") {
      const roomId = parsedData.roomId;
      const message = parsedData.message;

      if (!roomId || !message) {
        ws.send(JSON.stringify({
          type: 'error',
          message: 'Room ID and message are required'
        }));
        return;
      }

      // Check if user is in the room
      if (!user.rooms.includes(roomId)) {
        ws.send(JSON.stringify({
          type: 'error',
          message: 'You are not in this room'
        }));
        return;
      }

      try {
        // Save chat to database using the same structure as HTTP API
        const chatMessage = await prismaClient.chat.create({
          data: {
            roomId: roomId,
            message: message.trim(),
            userId: user.userId
          },
          include: {
            user: {
              select: {
                id: true,
                name: true,
                email: true
              }
            }
          }
        });

        // Broadcast to all users in the room (including sender)
        const chatResponse = {
          type: "chat",
          id: chatMessage.id,
          message: chatMessage.message,
          roomId: chatMessage.roomId,
          userId: chatMessage.userId,
          user: chatMessage.user,
          createdAt: chatMessage.createdAt
        };

        users.forEach(roomUser => {
          if (roomUser.rooms.includes(roomId) && roomUser.ws.readyState === WebSocket.OPEN) {
            roomUser.ws.send(JSON.stringify(chatResponse));
          }
        });

        console.log(`Chat message sent in room ${roomId} by ${user.userName}`);
      } catch (error) {
        console.error('Error saving chat message:', error);
        ws.send(JSON.stringify({
          type: 'error',
          message: 'Failed to send message'
        }));
      }
    }

    // Handle drawing events (for whiteboard functionality)
    else if (parsedData.type === "draw") {
      const roomId = parsedData.roomId;
      const drawData = parsedData.data;

      if (!roomId || !drawData) {
        ws.send(JSON.stringify({
          type: 'error',
          message: 'Room ID and draw data are required'
        }));
        return;
      }

      // Check if user is in the room
      if (!user.rooms.includes(roomId)) {
        ws.send(JSON.stringify({
          type: 'error',
          message: 'You are not in this room'
        }));
        return;
      }

      // Broadcast drawing data to other users in the room
      broadcastToRoom(roomId, {
        type: "draw",
        roomId,
        userId: user.userId,
        userName: user.userName,
        data: drawData,
        timestamp: new Date()
      }, ws);
    }

    // Handle cursor movement (for collaborative cursor tracking)
    else if (parsedData.type === "cursor_move") {
      const roomId = parsedData.roomId;
      const cursorData = parsedData.data;

      if (!roomId || !cursorData) {
        return; // Silently ignore invalid cursor data
      }

      // Check if user is in the room
      if (!user.rooms.includes(roomId)) {
        return; // Silently ignore if not in room
      }

      // Broadcast cursor position to other users in the room
      broadcastToRoom(roomId, {
        type: "cursor_move",
        roomId,
        userId: user.userId,
        userName: user.userName,
        data: cursorData
      }, ws);
    }

    // Handle get room info (similar to your HTTP GET /room/:slug)
    else if (parsedData.type === "get_room_info") {
      const roomId = parsedData.roomId;
      
      if (!roomId) {
        ws.send(JSON.stringify({
          type: 'error',
          message: 'Room ID is required'
        }));
        return;
      }

      try {
        const room = await prismaClient.room.findUnique({
          where: { id: roomId },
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
          ws.send(JSON.stringify({
            type: 'error',
            message: 'Room not found'
          }));
          return;
        }

        ws.send(JSON.stringify({
          type: 'room_info',
          room
        }));
      } catch (error) {
        console.error('Error fetching room info:', error);
        ws.send(JSON.stringify({
          type: 'error',
          message: 'Failed to fetch room info'
        }));
      }
    }

    // Unknown message type
    else {
      ws.send(JSON.stringify({
        type: 'error',
        message: `Unknown message type: ${parsedData.type}`
      }));
    }
  });

  // Handle connection close - FIXED VERSION
  ws.on('close', function close() {
    // Remove user from users array
    const userIndex = users.findIndex(u => u.ws === ws);
    if (userIndex !== -1) {
      const user = users[userIndex];
      
      // Add null/undefined check for extra safety
      if (!user) {
        console.warn('User not found despite valid index');
        return;
      }
      
      // Notify all rooms that user left
      user.rooms.forEach(roomId => {
        broadcastToRoom(roomId, {
          type: 'user_left',
          userId: user.userId,
          userName: user.userName,
          roomId,
          message: `${user.userName} disconnected`
        });
      });

      users.splice(userIndex, 1);
      console.log(`User ${user.userName} (${user.userId}) disconnected`);
    }
  });

  // Handle connection error
  ws.on('error', function error(err) {
    console.error('WebSocket error:', err);
    // Don't close connection on error, let it handle gracefully
  });
});

console.log('🚀 WebSocket server running on port 8080');

// Cleanup function for graceful shutdown
process.on('SIGINT', () => {
  console.log('Shutting down WebSocket server...');
  wss.close(() => {
    console.log('WebSocket server closed');
    process.exit(0);
  });
});

process.on('SIGTERM', () => {
  console.log('Shutting down WebSocket server...');
  wss.close(() => {
    console.log('WebSocket server closed');
    process.exit(0);
  });
});
