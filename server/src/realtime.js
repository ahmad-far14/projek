import { Server } from 'socket.io';
import { ctx } from './ctx.js';
import { userFromToken } from './auth.js';
import { updateDriverLocation } from './drivers.js';
import { pushForEvent } from './push.js';

export function initRealtime(httpServer) {
  const io = new Server(httpServer, { cors: { origin: true } });
  io.use((socket, next) => {
    const user = userFromToken(socket.handshake.auth?.token);
    if (!user) return next(new Error('unauthorized'));
    socket.data.userId = user.id;
    socket.data.role = user.role;
    next();
  });
  io.on('connection', (socket) => {
    const { userId, role } = socket.data;
    socket.join(`user:${userId}`);
    if (role === 'admin') socket.join('admins');
    socket.on('driver:location', (p, ack) => {
      if (role !== 'driver') return;
      try {
        updateDriverLocation(userId, p);
        if (typeof ack === 'function') ack({ ok: true });
      } catch (e) {
        if (typeof ack === 'function') ack({ ok: false, error: e.message });
      }
    });
  });
  ctx.io = io;
  return io;
}

export function emitToUser(userId, event, data) {
  if (ctx.onEmit) ctx.onEmit(userId, event, data);
  if (ctx.io && userId) ctx.io.to(`user:${userId}`).emit(event, data);
  if (userId) pushForEvent(userId, event, data);
}

export function emitAdmins(event, data) {
  if (ctx.io) ctx.io.to('admins').emit(event, data);
}
