export type Player = {
    id: string;
    nick: string;
    socketId: string;
    points: number;
}

export type Room = {
    code: string;
    name: string;
    players: Player[];
    hostId: string;
    current: number; //which player's turn
    round: number;
    roundsTotal: number;
    currentPhrase: string;
    category: string;
    guessedLetters: string[];
    state: "waiting" | "playing" | "finished";
    turnState: "init" | "spin" | "guess" | "result";
} | null

export type RoundState = {
    currentPlayer: Player,
    round: number,
    roundsTotal: number,
    category: string,
    guessedLetters: string[],
    guessedLayout: string[],
    turnState: "init" | "spin" | "guess" | "result";
}