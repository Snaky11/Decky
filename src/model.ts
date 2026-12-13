import { invoke } from '@tauri-apps/api/core';

export const platforms = ['Steam', 'Epic Games', 'Xbox', 'EA', 'Ubisoft Connect', 'GOG'] as const;
export const sections = {continue: 'Continue playing', recent: 'Recently played', favorites: 'Favorite games', added: 'Recently added', statistics:'Gaming statistics', hardware:'Hardware monitoring', quick:'Quick launch', shuffle:'Random game picker',retro:'Retro gaming statistics',friends:'Friends activity'} as const;
export const defaultWidgets: Section[] = ['continue','recent','favorites','added'];
export const statusNames = {'not-started':'Not started',playing:'Playing',completed:'Completed','on-hold':'On hold',dropped:'Dropped'} as const;
export type GameStatus = keyof typeof statusNames;
export type NoticeKind = 'games'|'scan'|'themes'|'backup'|'errors'|'updates'|'general';
export type Appearance = {palette:'original'|'midnight'|'graphite'|'frost'|'oled';coverSize:number;sidebarWidth:number;compact:boolean;speed:number;radius:number;backgroundBlur:number;backgroundOpacity:number;backgroundEnabled:boolean};
export type Section = keyof typeof sections;
export type Page = 'Home' | 'Library' | 'Statistics' | 'Performance' | 'Workshop' | 'Friends' | 'Profile' | 'Settings' | 'Updates';
export type Settings = {
  theme: 'dark' | 'light' | 'system'; accent: string; scale: number; animations: boolean; splash: boolean; splashAlwaysAnimate: boolean;
  autostart: boolean; minimizeTray: boolean; closeTray: boolean; remember: boolean; autoscan: boolean;
  artwork: boolean; platforms: string[]; directories: string[]; dashboard: Section[]; discord: string;
  appearance: Appearance; widgetSizes: Partial<Record<Section,1|2>>; quickGames: string[];
  monitorMs: number; richPresence: boolean; discordShareGame: boolean; discordApplicationId:string; mutedNotifications: NoticeKind[];
  controller: ControllerSettings;
  emulation: Emulation;
  updates:{channel:'stable'|'beta';autoCheck:boolean};
  workshopAutoUpdates:boolean;
};
export type RetroMetadata={title:string;year:string;developer:string;publisher:string;genre:string;description:string;source:string;artworkId:number|null;checkedName:string};
export type RetroGame={console:string;path:string;emulator:string;fullscreen:boolean|null;saveFile:string;metadata:RetroMetadata};
export type Emulator={id:string;kind:string;name:string;exe:string;systems:string[];args:string[];core:string;saveDir:string;configDir:string};
export type Emulation={emulators:Emulator[];directories:{path:string;console:string}[];defaults:Record<string,string>;formats:Record<string,string[]>;
  autoscan:boolean;fullscreen:boolean;visibility:'both'|'library'|'retro';metadata:boolean;backupAfterPlay:boolean;backupDir:string;retain:number;minimize:boolean;restore:boolean};
export type ControllerSettings = {
  enabled:boolean; preferred:string; bindings:number[]; profiles:Record<string,number[]>;
  deadzone:number; sensitivity:number; vibration:boolean; symbols:'auto'|'xbox'|'playstation'|'switch';
  bigStart:boolean; bigConnect:boolean; returnBig:boolean; bigScale:number;
  launchAnimation:boolean; shuffleAnimation:boolean; minimizeGame:boolean; restoreGame:boolean;
};
export type Game = {
  id: string; name: string; platform: string; exe: string; uri: string; root: string; steamId: number | null;
  added: number; missing: boolean; favorite: boolean; args: string[]; collections: string[]; notes: string;
  customCover: boolean; customBackground: boolean; played: number; lastPlayed: number | null;
  installedAt: number|null; hidden: boolean; tags: string[]; status:GameStatus; rating:number; private:boolean;
  retro:RetroGame|null;retroReady:boolean;retroEmulator:string;
};
export type Snapshot = {settings: Settings; games: Game[]; hidden: Game[]; collections: string[]; workshopCollections:string[];allTime: number; running: string[]};
export const gamePlatform=(game:Game)=>game.retro?.console??game.platform;
export const canLaunch=(game:Game)=>!game.missing&&!game.hidden&&(game.retro?game.retroReady:Boolean(game.exe||game.uri));
export function randomGame(games: Game[], exclude?:string) {
  const candidates=games.filter(canLaunch);
  const other=candidates.filter(game=>game.id!==exclude);
  const pool=other.length?other:candidates;
  return pool[Math.floor(Math.random()*pool.length)];
}
export const call = <T = void>(command: string, args?: Record<string, unknown>) => invoke<T>(command, args);
export function playtime(seconds: number) {
  if (seconds === 0) return '0 min';
  if (seconds < 60) return '<1 min';
  const min = Math.floor(seconds / 60);
  return min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min} min`;
}
export const date = (seconds: number | null) => seconds ? new Intl.DateTimeFormat(undefined, {dateStyle: 'medium'}).format(seconds * 1000) : 'Never';

