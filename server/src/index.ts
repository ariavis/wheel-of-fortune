import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import type { Room, Player } from './types/room.ts';
import expressLayouts from 'express-ejs-layouts';
import { randomBytes, randomUUID } from "node:crypto";

const app = express();
const server = createServer(app);
app.set('view engine', 'ejs');
app.use(express.urlencoded({ extended: true }));
const io = new Server(server);
export const rooms = new Map<string, Room>();

function createCode(name: string): string {
    let available = false;
    let code = "";
    while(!available){
        code = randomBytes(5).toString("hex");
        available = !rooms.has(code);
        console.log(code);
    }
    return name + code;
}
function createRoom(name: string, rounds: number, host: Player) : Room {
    if(rounds < 2 || rounds > 20) return null;
    if(name.length > 10 || name.length < 3) return null;
    const code = createCode(name);
    const room: Room = {
        code: code,
        name: name,
        players: [host],
        hostId: host.id,
        current: 0,
        round: 0,
        roundsTotal: rounds,
        currentPhrase: "",
        category: "",
        guessedLetters: [],
        state: "waiting",
        turnState: "init"
    };
    rooms.set(code, room);
    return room;
}

io.on('connection', (socket) => {
  console.log('a user connected');
  socket.on('disconnect', () => {
    console.log('user disconnected');
  });
});


app.get('/', (req, res) => {
  res.render('index');
});
app.get('/rooms', (req, res) => {
  res.render('rooms', { rooms: Array.from(rooms.values())});
});
app.get('/create', (req, res) => {
    res.render('create', {error: null});
});
app.post('/create', (req, res) => {
    const {roomName, roundNumber} = req.body;
    const host: Player = {
      id: randomUUID(),
      nick: "stopgap",
      socketId: "",
      points: 0
    };
    console.log("send");
    const room: Room = createRoom(roomName, Number(roundNumber), host);
    console.log("help");
    if(room == null) res.render('create', {error: 'invalid data', roomName, roundNumber});
    else res.redirect('/game/' + room.code);
});
app.get('/game/:room', (req, res) => {
    res.render('game', {roomCode: req.params.room});
});

server.listen(3000, () => {
  console.log('server running at http://localhost:3000');
});