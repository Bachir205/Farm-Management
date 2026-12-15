import { useEffect, useState } from "react";
import { useFarm } from "@/features/farm/farm-context";
import { useAuth } from "@/features/auth/auth-context";
import { useDatabase } from "@/lib/db/database-context";
import { useSync } from "@/features/sync/sync-context";
import { pictureUri, watchPictures } from "./photo-storage";
import { validPhoto } from "./sheep-photos";

export function useSheepPhotoUri(photoPath?: string | null) {
  const database = useDatabase();
  const { farm } = useFarm();
  const { user } = useAuth();
  const { lastResult } = useSync();
  const path = farm && photoPath && validPhoto(photoPath, farm.id) ? photoPath : null;
  const id = user?.id;
  const [value, setValue] = useState<{ path: string; uri: string | null; id: string }>();
  useEffect(() => {
    if (!path || !id) return;
    let sequence = 0;
    const load = () => {
      const request = ++sequence;
      const show = (uri: string | null) => {
        if (request === sequence) setValue({ path, uri, id });
      };
      pictureUri(database, path, lastResult?.ok === true, id, show)
        .then(show)
        .catch(() => undefined);
    };
    const stop = watchPictures((changed) => {
      if (changed === path) load();
    });
    load();
    return () => {
      sequence++;
      stop();
    };
  }, [database, id, path, lastResult]);
  return value && value.path === path && value.id === id ? value.uri : null;
}
