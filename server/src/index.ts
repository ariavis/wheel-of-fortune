import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import type { Room, Player, RoundState, Result } from './types/room.ts';
import expressLayouts from 'express-ejs-layouts';
import { randomBytes, randomUUID } from "node:crypto";

const app = express();
const server = createServer(app);
app.set('view engine', 'ejs');
app.use(express.urlencoded({ extended: true }));
const io = new Server(server);
export const rooms = new Map<string, Room>();
const packages = {
  przedmiot: ['uchwyt rowerowy na budyń'],
  serial: ['klinika samotnego sera'],
}
const categories = Object.keys(packages) as (keyof typeof packages)[];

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
    if(!Number.isInteger(rounds) || rounds < 2 || rounds > 20) return null;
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
        guessedLetters: new Set<string>(),
        state: "waiting",
        turnState: "init"
    };
    rooms.set(code, room);
    return room;
}

io.on('connection', (socket) => {
  console.log('a user connected');
  socket.on('join-room', ({ roomCode, player }) => {
    const room = rooms.get(roomCode);
    if(!room) return;
    const pl = room.players.find(p => p.id === player);
    if(!pl) return;
    socket.join(roomCode);
    pl.socketId = socket.id;
    io.to(roomCode).emit('players-updated', room.players);
});
socket.on('start-game', ({ roomCode, player }) => {
    const room = rooms.get(roomCode);
    if(!room) return;
    if(room.hostId !== player) return;
    if(room.state !== 'waiting') return;
    if(room.players.length < 2) return;
    room.state = 'playing';
    const category = categories[Math.floor(Math.random() * categories.length)];
    const watchwords = Object.values(packages[category]);
    const watchword = watchwords[Math.floor(Math.random() * watchwords.length)];
    room.currentPhrase = watchword;
    room.category = category;
    io.to(roomCode).emit('game-started');
});

  socket.on('start-round', ({ roomCode, player}) => {
    const room = rooms.get(roomCode);
    if(!room) return;
    if(room.players.length < 2) return;
    const guessedLayout = [];
    for(let i = 0; i < room.currentPhrase.length; i++){
        if(room.currentPhrase[i] === ' ') guessedLayout[i] = room.currentPhrase[i];
        else guessedLayout[i] = '_';
      }
    const state : RoundState = {
    currentPlayer: room.players[0], //in the future it would probably be nice to randomize it
    round: 0,
    roundsTotal: room.roundsTotal,
    category: room.category,
    guessedLetters: [],
    guessedLayout: guessedLayout,
    turnState: "init"
    }
    io.to(roomCode).emit('round-started', state);
    const currentPlayer = room.players[room.current];
    io.to(currentPlayer.socketId).emit('your-turn');
  });
  socket.on('check-letter', ({ roomCode, player, letter}) => {
    console.log('guessed: ', letter);
    if(letter.length != 1) return;
    const room = rooms.get(roomCode);
    if(!room) return;
    if(room.players.length < 2) return;
    if(player != room.players[room.current].id) return;
    if(room.guessedLetters.has(letter)) io.to(roomCode).emit('already-guessed');
    else{
      const guessedLayout = [];
      let guessed = 0;
      let missing = false;
      for(let i = 0; i < room.currentPhrase.length; i++){
        if(room.currentPhrase[i] === letter){
          guessed++;
          room.guessedLetters.add(letter);
        }
        if(room.currentPhrase[i] === ' ' || room.guessedLetters.has(room.currentPhrase[i])) guessedLayout[i] = room.currentPhrase[i];
        else{
          guessedLayout[i] = '_';
          missing = true;
        }
      }
      if(!missing) io.to(roomCode).emit('guess-result-end', room.currentPhrase);
      const res: Result = {
        guessedLetter: letter,
        guessedLayout: guessedLayout,
        guessedQuantity: guessed
      }
      if(guessed === 0){
        room.current = (room.current + 1) % room.players.length;
        io.to(roomCode).emit('guess-result-fail', res);
        io.to(room.players[room.current].socketId).emit('your-turn');
      }
      else io.to(roomCode).emit('guess-result-success', res);
    }
  });
  socket.on('check-word', ({ roomCode, player, word }) => {
    const room = rooms.get(roomCode);
    if(!room) return;
    if(room.players.length < 2) return;
    if(player != room.players[room.current].id) return;
    if(word === room.currentPhrase) io.to(roomCode).emit('guess-result-end', word);
    else{
      room.current = (room.current + 1) % room.players.length;
        io.to(roomCode).emit('guess-word-result-fail', word);
        io.to(room.players[room.current].socketId).emit('your-turn');
    }
    
  });
  socket.on('disconnect', () => {
    console.log('user disconnected');
  });
});


app.get('/', (req, res) => {
  res.render('index');
});
app.get('/rooms', (req, res) => {
  res.render('rooms', { rooms: Array.from(rooms.values()), error: req.query.error? 'room unavailable': null});});
app.get('/create', (req, res) => {
    res.render('create', {error: null});
});
app.post('/create', (req, res) => {
    const {roomName, roundNumber, nick} = req.body;
    const host: Player = {
      id: randomUUID(),
      nick: nick? nick : 'anonymous',
      socketId: "",
      points: 0
    };
    console.log("send");
    const room: Room = createRoom(roomName, Number(roundNumber), host);
    console.log("help");
    if(room == null) res.render('create', {error: 'invalid data', roomName, roundNumber});
    else res.render('room', {room: room, player: host.id, isHost: true});
});
app.post('/join/:code', (req, res) => {
    const room = rooms.get(req.params.code);
    const {nick} = req.body;
    if(!room || room.state !== 'waiting') return res.redirect('/rooms?error=room-unavailable');
    const player: Player = {
        id: randomUUID(),
        nick: nick? nick : 'anonymous',
        socketId: '',
        points: 0
    };
    room.players.push(player);
    res.render('room', {room: room, player: player.id, isHost: room.hostId === player.id});
});
app.get('/game/:code/:player', (req, res) => {
  console.log('help please');
    const room = rooms.get(req.params.code);
    const {player, code} = req.params;
    if(!room || !room.players.some(p => p.id === player)) res.send("room not available");
    else res.render('game', {roomCode: code, player: player});
});

server.listen(3000, () => {
  console.log('server running at http://localhost:3000');
});