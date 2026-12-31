import { io } from 'socket.io-client';
import { getAuthToken } from './auth';

import { SOCKET_URL } from './config';

// Kết nối tới backend WebSocket, có thể đổi bằng VITE_SOCKET_URL
export const socket = io(SOCKET_URL, {
  auth: callback => callback({ token: getAuthToken() }),
  autoConnect: false, // Mình sẽ chủ động connect khi user vào phòng khám
});