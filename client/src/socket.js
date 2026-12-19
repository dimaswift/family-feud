import { io } from 'socket.io-client';

// In production the page is served by the node server, so the socket uses the same origin.
// When developing, Vite runs on 5173 and the server on 3000 by default;
// VITE_SOCKET_URL='' forces same-origin in dev too (used with the vite proxy, see vite.config.js).
const DEV_SOCKET_URL = import.meta.env.VITE_SOCKET_URL;
const URL = import.meta.env.PROD
    ? undefined
    : (DEV_SOCKET_URL !== undefined ? (DEV_SOCKET_URL || undefined) : `http://${window.location.hostname}:3000`);

export const socket = io(URL, {
    autoConnect: true,
    reconnection: true,
});
