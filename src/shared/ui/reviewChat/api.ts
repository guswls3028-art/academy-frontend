import api from "@/shared/api/axios";

const base = "/community/review-chat";
export type Message = { id: number; body: string; sender_name: string; sender_role: string; mine: boolean; created_at: string };
export type Room = {
  id: string; kind: "direct" | "lecture" | "section" | "staff"; title: string;
  peer_role: string | null; lecture_id: number | null; last_message: Message | null; unread_count: number;
};
export type Contact = { member_id: number; name: string; role: string };
export const roomsKey = (userId: number) => ["jsw-review-chat", userId, "rooms"] as const;
export const messagesKey = (userId: number, room: string) => ["jsw-review-chat", userId, "messages", room] as const;
const roomPath = (id: string) => base + "/rooms/" + encodeURIComponent(id);

export async function listRooms() {
  const { data } = await api.get<{ rooms: Room[] }>(base + "/rooms/");
  if (!Array.isArray(data?.rooms) || data.rooms.some(room =>
    !Number.isSafeInteger(room?.unread_count) || room.unread_count < 0
  )) {
    throw new Error("대화방의 안 읽은 메시지 수를 확인하지 못했습니다.");
  }
  return data.rooms;
}
export async function listContacts(audience: string, q: string, lecture: string, offset: number) {
  return (await api.get<{ contacts: Contact[]; has_more: boolean }>(base + "/contacts/", {
    params: { audience, q, lecture_id: lecture || undefined, offset },
  })).data;
}
export async function openDirect(memberIds: number[]) {
  return (await api.post<{ rooms: Room[] }>(base + "/direct/", { member_ids: memberIds })).data.rooms;
}
export async function listMessages(room: string, before?: number) {
  return (await api.get<{ messages: Message[]; has_more: boolean }>(roomPath(room) + "/messages/", { params: { before } })).data;
}
export async function sendMessage(room: string, clientId: string, body: string) {
  return (await api.post<Message>(roomPath(room) + "/messages/", { client_id: clientId, body })).data;
}
export async function markRead(room: string, messageId: number) {
  return (await api.post<{ last_read_id: number }>(roomPath(room) + "/read/", { message_id: messageId })).data;
}
export function roleLabel(role: string | null) {
  return ({ student: "학생", parent: "학부모", teacher: "강사", owner: "원장", admin: "관리자", staff: "교직원" })[role ?? ""] ?? "교직원";
}
export function roomLabel(room: Room) {
  if (room.kind === "direct") return roleLabel(room.peer_role) + " · 1:1";
  return room.kind === "staff" ? "교직원 단체" : "반 단체";
}

export const contactsKey = (user: number, audience: string, q: string, lecture: string, offset: number) =>
  ["jsw-review-chat", user, "contacts", audience, q, lecture, offset] as const;
export const messagePageKey = (user: number, room: string, before?: string | number | null) =>
  [...messagesKey(user, room), before ?? "latest"] as const;
