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