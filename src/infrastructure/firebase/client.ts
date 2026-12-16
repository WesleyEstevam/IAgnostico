"use client";

import { getApp, getApps, initializeApp } from "firebase/app";
import {
  getAuth,
  inMemoryPersistence,
  setPersistence,
  type Auth,
} from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { getMessaging, isSupported, type Messaging } from "firebase/messaging";
import { getFirebaseClientConfig } from "@/shared/config/firebase-env";

let authPersistencePromise: Promise<void> | undefined;

function getFirebaseApp() {
  return getApps().length ? getApp() : initializeApp(getFirebaseClientConfig());
}

export async function getFirebaseAuth(): Promise<Auth> {
  const auth = getAuth(getFirebaseApp());
  authPersistencePromise ??= setPersistence(auth, inMemoryPersistence);
  await authPersistencePromise;
  return auth;
}

export function getFirebaseFirestore() {
  return getFirestore(getFirebaseApp());
}

export async function getFirebaseMessaging(): Promise<Messaging | null> {
  if (!(await isSupported())) return null;
  return getMessaging(getFirebaseApp());
}
