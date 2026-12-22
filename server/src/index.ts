import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import type { Room, Player, RoundState, Result, Letter } from './types/room.ts';
import expressLayouts from 'express-ejs-layouts';
import { randomBytes, randomUUID } from "node:crypto";
import path from 'path';
import { fileURLToPath } from 'url';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = createServer(app);
app.use('/css', express.static(path.join(__dirname, '../css')));
app.set('view engine', 'ejs');
//app.set('views', path.join(__dirname, '../views'));
app.use(express.urlencoded({ extended: true }));
const io = new Server(server);
export const rooms = new Map<string, Room>();
const roomTimeouts = new Map<string, NodeJS.Timeout>();
const playerTimeouts = new Map<string, NodeJS.Timeout>();
const packages = {
  przedmiot: ['uchwyt rowerowy na budyń'],
  serial: ['klinika samotnego sera'],
}
const prizes = [1000, 2000, 3000, 4000, 5000, 'bankrupt', 6000, 7000, 8000, 'turn loss', 10000, 12000];
const vowels = new Set<string>(['a', 'ą', 'e', 'ę', 'i', 'o', 'ó', 'u', 'y']);
const vowelCost = 250;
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
        failedGuesses: [],
        state: "waiting",
        turnState: 'init',
        vowelsLeft: true,
        consonantsLeft: true,
        spinPrize: 0,
        drawnIndex: 0
    };
    rooms.set(code, room);
    return room;
}
function nextPlayer(room: Room, offset: number = 1){
  if(room === null) return;
  for(let i = offset; i < room.players.length; i++){
    const index = (room.current + i) % room.players.length;
    if(room.players[index].active){
       room.current = index;
       return;
    }
  }
}
function drawPrize(player: Player, room: Room): number{
  const index: number = Math.floor(Math.random() * 12);
  if(room === null) return 0;
  return index;
}
function updatePoints(player: Player, room: Room, guessed: number){
  if(room === null) return;
  io.to(room.players[room.current].socketId).emit('increase-amount', room.spinPrize * guessed);
  player.pointsInRound += room.spinPrize * guessed;
}

function endRound(room: Room, winner: Player){
  if(room === null) return;
  winner.points += winner.pointsInRound;
  room.players.forEach((p) => p.pointsInRound = 0);
  room.spinPrize = 0;
}
function isVowel(letter: string): boolean {return vowels.has(letter.toLowerCase())}
function isConsonant(letter: string): boolean {return !isVowel(letter)}
function handleIndex(room: Room, index: number){
  if(room === null) return;
  const player = room.players[room.current];
  if(typeof prizes[index] === 'number'){
    room.spinPrize = prizes[index];
    room.turnState = 'spin';
    io.to(room.code).emit('guess-enabled', room.players);
  }
  else if(prizes[index] === 'bankrupt'){
    player.pointsInRound = 0;
    room.spinPrize = 0;
    nextPlayer(room);
    room.turnState = 'init';
    io.to(room.code).emit('update-state', room.players);
    io.to(room.players[room.current].socketId).emit('your-turn');
    io.to(room.code).except(room.players[room.current].socketId).emit('lose-turn', room.players[room.current]);
  }
  else{
    nextPlayer(room);
    room.turnState = 'init';
    io.to(room.players[room.current].socketId).emit('your-turn');
    io.to(room.code).except(room.players[room.current].socketId).emit('lose-turn', room.players[room.current]);
  }
}
function sendResults(room: Room){
  if(!room) return;
  room.state = 'finished';
  //const sortedPlayers = [...room.players].sort((a, b) => b.points - a.points);
  io.to(room.code).emit('end', room.players); //frontend will sort it by itself
}
function sendRoomState(socket: any, room: Room) {
    if(room === null) return;
    const guessedLayout = Array.from(room.currentPhrase, letter => ({content: letter === ' ' || room.guessedLetters.has(letter)? letter : '_', new: false}));
    socket.emit('room-state', {
        state: room.state,
        turnState: room.turnState,
        players: room.players,
        hostId: room.hostId,
        currentPlayer: room.players[room.current],
        round: room.round,
        roundsTotal: room.roundsTotal,
        category: room.category,
        guessedLayout: guessedLayout,
        prizes: prizes,
        currentPhrase: room.turnState === 'result' ? room.currentPhrase: undefined, //send only after finishing round
        vowelsLeft: room.vowelsLeft,
        consonantsLeft: room.consonantsLeft,
        spinIndex: room.drawnIndex,
        failedGuesses: room.failedGuesses
    });
}
function getGuessedLayout(room: Room): Letter[] {
    if(room === null) return [];
    return Array.from(room.currentPhrase, letter => ({
          content: letter === ' ' ? ' ' : '_',
          new: false
      }));
}
function roomVowelState(room: Room){
  if(room === null) return;
  room.vowelsLeft = false;
}
function roomConsonantState(room: Room){
  if(room === null) return;
  room.consonantsLeft = false;
}
function phraseState(room: Room, letter: string, guessedLayout: Letter[], message: string, onTypeNotLeft: (r: Room) => void, isGivenTypeLetter: (a: string)  => boolean, action: ((p: Player, r: Room, g: number) => void) | null){
  if(room === null) return;
  let guessed = 0;
      let typeLeft = false;
      let missing = false;
      for(let i = 0; i < room.currentPhrase.length; i++){
        room.guessedLetters.add(letter);
        let newLetter = false;
        if(room.currentPhrase[i] === letter){
          guessed++;
          newLetter = true;
        }
        if(room.currentPhrase[i] === ' ' || room.guessedLetters.has(room.currentPhrase[i])){
          guessedLayout[i].content = room.currentPhrase[i];
          guessedLayout[i].new = newLetter;
        }
        else{
          if(isGivenTypeLetter(room.currentPhrase[i])) typeLeft = true;
          guessedLayout[i].content = '_';
          missing = true;
        }
      }
      const res: Result = {
        guessedLetter: letter,
        guessedLayout: guessedLayout,
        guessedQuantity: guessed
      }
      room.turnState = 'init';
      if(guessed === 0){
        room.failedGuesses.push(letter);
        io.to(room.players[room.current].socketId).emit('lose-turn');
        nextPlayer(room);
        io.to(room.code).emit('guess-result-fail', res);
        io.to(room.players[room.current].socketId).emit('your-turn');
        io.to(room.code).except(room.players[room.current].socketId).emit('lose-turn', room.players[room.current]);
      }
      else{
        if(action != null) action(room.players[room.current], room, guessed);
        io.to(room.code).emit('guess-result-success', res, room.players);
        if(!typeLeft){
          io.to(room.code).emit(message, res, room.players);
          onTypeNotLeft(room);
        }
        io.to(room.players[room.current].socketId).emit('your-turn');
        io.to(room.code).except(room.players[room.current].socketId).emit('lose-turn', room.players[room.current]);
      }
      if(!missing){
        endRound(room, room.players[room.current]);
        nextPlayer(room);
        room.turnState = 'result';
        io.to(room.code).emit('guess-result-end', room.currentPhrase, room.players);
      }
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
    pl.active = true;
    const timeout = roomTimeouts.get(roomCode);
    if(timeout){
        clearTimeout(timeout);
        roomTimeouts.delete(roomCode);
    }
    const timeoutPlayer = playerTimeouts.get(player);
    if(timeoutPlayer){
        clearTimeout(timeoutPlayer);
        playerTimeouts.delete(player);
    }
    socket.data.roomCode = roomCode;
    io.to(roomCode).emit('players-updated', room.players);
    io.to(pl.socketId).emit('render-wheel', prizes);
    sendRoomState(socket, room);
});
socket.on('start-game', ({ roomCode, player }) => {
    const room = rooms.get(roomCode);
    if(!room) return;
    if(room.hostId !== player) return;
    if(room.state !== 'waiting') return;
    if(room.players.length < 2){
      const pl = room.players.find(p => p.id === player);
    if(!pl) return;
      io.to(pl.socketId).emit('not-enough');
      return;
    }
    room.state = 'playing';
    io.to(roomCode).emit('game-started');
    console.log('sent game started');
});

  socket.on('start-round', ({ roomCode, player}) => {
    const room = rooms.get(roomCode);
    if(!room) return;
    if(room.players.length < 1) return;
    if(player != room.hostId) return;
    if(room.turnState != 'result' && room.round != 0) return;
    room.failedGuesses = [];
    room.round++;
    if(room.round > room.roundsTotal){
      //room.round++;
      sendResults(room);
      return;
    }
    room.guessedLetters.clear();
    const category = categories[Math.floor(Math.random() * categories.length)];
    const watchwords = Object.values(packages[category]);
    const watchword = watchwords[Math.floor(Math.random() * watchwords.length)];
    room.currentPhrase = watchword;
    room.category = category;
    const guessedLayout: Letter[] = Array.from(room.currentPhrase,
      letter => ({
          content: letter === ' ' ? ' ' : '_',
          new: false
      }));
    const state : RoundState = {
    currentPlayer: room.players[room.current], //in the future it would probably be nice to randomize it
    round: room.round,
    roundsTotal: room.roundsTotal,
    category: room.category,
    guessedLetters: [],
    guessedLayout: guessedLayout,
    turnState: 'init'
    }
    room.turnState = 'init';
    room.consonantsLeft = true;
    room.vowelsLeft = true;
    io.to(roomCode).emit('round-started', state, room.players);
    const currentPlayer = room.players[room.current];
    io.to(currentPlayer.socketId).emit('your-turn');
    io.to(room.code).except(currentPlayer.socketId).emit('lose-turn', currentPlayer);
  });
  socket.on('check-letter', ({ roomCode, player, letter}) => {
    console.log('guessed: ', letter);
    if(letter.length != 1) return;
    const room = rooms.get(roomCode);
    if(!room) return;
    else if(room.players.length < 1) return;
    else if(player != room.players[room.current].id) return;
    else if(room.turnState != 'spin') return;
    else if(room.guessedLetters.has(letter)) io.to(room.players[room.current].socketId).emit('already-guessed');
    else if(isVowel(letter)) io.to(room.players[room.current].socketId).emit('not-consonant');
    else{
      const guessedLayout: Letter[] = getGuessedLayout(room);
      phraseState(room, letter.toLowerCase(), guessedLayout, 'no-consonants-left', roomConsonantState, isConsonant, updatePoints);
    }
  });
  socket.on('check-vowel', ({ roomCode, player, vowel}) => {
    console.log('guessed: ', vowel);
    if(vowel.length != 1) return;
    const room = rooms.get(roomCode);
    if(!room) return;
    else if(room.players.length < 1) return;
    else if(player != room.players[room.current].id) return;
    else if(room.turnState != 'init') return;
    else if(room.guessedLetters.has(vowel)) io.to(room.players[room.current].socketId).emit('already-guessed');
    else if(room.players[room.current].pointsInRound < vowelCost) io.to(room.players[room.current].socketId).emit('insufficient-funds');
    else if(!isVowel(vowel)) io.to(room.players[room.current].socketId).emit('not-vowel');
    else{
      room.players[room.current].pointsInRound -= vowelCost;
      io.to(room.players[room.current].socketId).emit('decrease-amount', vowelCost);
      const guessedLayout: Letter[] = getGuessedLayout(room);
      phraseState(room, vowel.toLowerCase(), guessedLayout, 'no-vowels-left', roomVowelState, isVowel, null);
    }
  });
  socket.on('check-word', ({ roomCode, player, word }) => {
    const room = rooms.get(roomCode);
    if(!room) return;
    else if(room.players.length < 1) return;
    else if(player != room.players[room.current].id) return;
    else if(room.turnState != 'init') return; //after spin there is no going back
    else if(word === room.currentPhrase){
      endRound(room, room.players[room.current]);
      nextPlayer(room);
      room.turnState = 'result';
      io.to(roomCode).emit('guess-result-end', word, room.players);
    }
    else{
      room.failedGuesses.push(word);
      io.to(room.players[room.current].socketId).emit('lose-turn');
      nextPlayer(room);
      room.turnState = 'init';
      io.to(roomCode).emit('guess-word-result-fail', word);
      io.to(room.players[room.current].socketId).emit('your-turn');
      io.to(room.code).except(room.players[room.current].socketId).emit('lose-turn', room.players[room.current]);
    }
  });
  socket.on('spin-wheel', ({ roomCode, player }) => {
    const room = rooms.get(roomCode);
    if(!room) return;
    else if(room.players.length < 1) return;
    else if(player != room.players[room.current].id){
      console.log('current: ', room.current);
      return;
    }
    else if(room.turnState != 'init') return;
    else{
      room.turnState = 'spinning';
      const index = drawPrize(room.players[room.current], room);
      room.drawnIndex = index;
      io.to(roomCode).emit('spin-wheel', index);
    }
    
  });
  socket.on('spin-end', ({ roomCode, player }) => {
    const room = rooms.get(roomCode);
    if(!room) return;
    else if(room.players.length < 1) return;
    else if(player != room.players[room.current].id) return;
    else if(room.turnState != 'spinning') return;
    else{
      handleIndex(room, room.drawnIndex);
    }
    
  });
  socket.on('disconnect', () => {
    console.log('user disconnected');
    const roomCode = socket.data.roomCode;
    if (!roomCode) return;
    const room = rooms.get(roomCode);
    if (!room) return;
    const index = room.players.findIndex(p => p.socketId === socket.id);
    if(index === -1) return;
    const disconnectedPlayer = room.players[index];
    const timeout = setTimeout(() => {
        disconnectedPlayer.active = false;
        const firstActive = room.players.findIndex(p => p.active);
        if(firstActive === -1){
          const timeout = setTimeout(() => {
            const inactiveRoom = rooms.get(roomCode);
            if(inactiveRoom != null) rooms.delete(roomCode);
            roomTimeouts.delete(roomCode);
          }, 5 * 60 * 1000);
          roomTimeouts.set(roomCode, timeout);
          return;
        }
        if(room.hostId === disconnectedPlayer?.id){
          room.hostId = room.players[firstActive].id;
          io.to(roomCode).emit('host-change', room.hostId);
        }
        if(!room.players[room.current].active) nextPlayer(room);
        io.to(roomCode).emit('players-updated', room.players); 
        io.to(room.players[room.current].socketId).emit('your-turn');
        console.log('player inactive');
      }, 20 * 1000);
      playerTimeouts.set(disconnectedPlayer.id, timeout);
  });
  socket.on('leave', () => {
    const roomCode = socket.data.roomCode;
    if (!roomCode) return;
    const room = rooms.get(roomCode);
    if (!room) return;
    const index = room.players.findIndex(p => p.socketId === socket.id);
    if(index === -1) return;
    const disconnectedPlayer = room.players[index];
    room.players.splice(index, 1);
    if(room.players.length === 0){
        rooms.delete(roomCode);
        return;
      }
    if(index < room.current) room.current--;
    else if(index === room.current){
      nextPlayer(room, 0);
      room.turnState = 'init';
      io.to(room.players[room.current].socketId).emit('your-turn');
    }
    if(room.hostId === disconnectedPlayer?.id){
      room.hostId = room.players[0].id;
      io.to(roomCode).emit('host-change', room.hostId);
    }
    console.log('removing: ', index);
      console.log('new current: ', room.current);
      console.log(room.players);
    io.to(roomCode).emit('players-updated', room.players);
  });
});


app.get('/', (req, res) => {
  res.render('index');
});
app.get('/rooms', (req, res) => {
  res.render('rooms', { rooms: Array.from(rooms.values()), error: req.query.error});});
app.get('/create', (req, res) => {
    res.render('create', {error: null});
});
app.post('/create', (req, res) => {
    const {roomName, roundNumber, nick} = req.body;
    const host: Player = {
      id: randomUUID(),
      nick: nick? nick : 'anonymous',
      socketId: "",
      points: 0,
      pointsInRound: 0
    };
    console.log("send");
    const room: Room = createRoom(roomName, Number(roundNumber), host);
    console.log("help");
    if(room == null) res.render('create', {error: 'invalid data', roomName, roundNumber});
    else res.redirect('/game/' + room.code + '/' + host.id);
});
app.post('/join/:code', (req, res) => {
    const room = rooms.get(req.params.code);
    const {nick} = req.body;
    if(!room || room.state !== 'waiting') return res.redirect('/rooms?error=room-unavailable');
    else if(room.players.some(player => player.nick === nick)) return res.redirect('/rooms?error=nick-taken');
    const player: Player = {
        id: randomUUID(),
        nick: nick? nick : 'anonymous',
        socketId: '',
        points: 0,
        pointsInRound: 0,
        active: false
    };
    room.players.push(player);
    res.redirect('/game/' + room.code + '/' + player.id);
});
app.get('/game/:code/:player', (req, res) => {
  console.log('help please');
    const room = rooms.get(req.params.code);
    const {player, code} = req.params;
    if(!room || !room.players.some(p => p.id === player)) res.send("room not available");
    else res.render('game', {room: room, roomCode: code, player: player, isHost: room.hostId === player});
});

server.listen(3000, () => {
  console.log('server running at http://localhost:3000');
});