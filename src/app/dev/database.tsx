import { Redirect } from "expo-router";
import { useState } from "react";
import { Platform, ScrollView, View } from "react-native";

import { useDatabase } from "@/lib/db/database-context";
import type { LocalDatabase, SqlValue } from "@/lib/db/local-database";
import { readSchemaVersion } from "@/lib/db/migrate";
import { newId } from "@/lib/db/new-id";
import { localSchema } from "@/lib/db/schema";
import { useOnScreenFocus } from "@/lib/navigation";
import { AppText, Button, Card, Row, Screen, ScreenHeader } from "@/lib/ui";

const noteKey = "dev.note";

type Report = {
  sqliteVersion: string;
  schemaVersion: number;
  journalMode: string;
  tables: { name: string; rows: number }[];
  note: string | null;
};

async function readReport(database: LocalDatabase): Promise<Report> {
  const sqlite = await database.first<{ version: string }>("select sqlite_version() as version");
  const journal = await database.first<{ journal_mode: string }>("pragma journal_mode");
  const names = await database.all<{ name: string }>(
    "select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name",
  );
  const tables = [];
  for (const { name } of names) {
    // A table name cannot be a "?" value. This one comes from the database itself.
    const counted = await database.first<{ count: number }>(`select count(*) as count from "${name}"`);
    tables.push({ name, rows: counted?.count ?? 0 });
  }
  const note = await database.first<{ value: string }>("select value from local_meta where key = ?", [noteKey]);

  return {
    sqliteVersion: sqlite?.version ?? "?",
    schemaVersion: await readSchemaVersion(database),
    journalMode: journal?.journal_mode ?? "?",
    tables,
    note: note?.value ?? null,
  };
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row items-center justify-between gap-3 py-1">
      <AppText variant="description" color="muted">
        {label}
      </AppText>
      <AppText variant="field">{value}</AppText>
    </View>
  );
}

// Development only: what the phone's database holds, and a note to write in it
// to see that it is still there after the app is closed, while someone is
// signed in: when nobody is, the app empties the database at each start, and
// the note goes with the rest. Open it at /dev/database. Its texts are fixed
// and are not part of the app, so they do not go through the translation files.
export default function DatabaseScreen() {
  const database = useDatabase();
  const [report, setReport] = useState<Report | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // Runs the change if there is one, then reads everything again.
  const refresh = async (change?: { sql: string; values: SqlValue[] }) => {
    try {
      if (change) {
        await database.run(change.sql, change.values);
      }
      setReport(await readReport(database));
      setProblem(null);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };
  useOnScreenFocus(() => void refresh());

  const writeNote = () =>
    void refresh({
      sql: "insert into local_meta (key, value) values (?, ?) on conflict (key) do update set value = excluded.value",
      values: [noteKey, `${newId()} at ${new Date().toISOString()}`],
    });
  const removeNote = () => void refresh({ sql: "delete from local_meta where key = ?", values: [noteKey] });

  if (!__DEV__) {
    return <Redirect href="/" />;
  }

  return (
    <Screen>
      <ScreenHeader eyebrow="Development only" title="Database" />
      <ScrollView contentContainerClassName="gap-3 px-5 pb-6 pt-2">
        {problem ? (
          <AppText variant="description" color="danger">
            {problem}
          </AppText>
        ) : null}
        {report ? (
          <>
            <Card>
              <Fact label="SQLite" value={report.sqliteVersion} />
              <Fact label="Schema version" value={`${report.schemaVersion} of ${localSchema.length}`} />
              <Fact label="Journal mode" value={report.journalMode} />
              <Fact label="Platform" value={Platform.OS} />
              {Platform.OS === "web" ? (
                <Fact label="Cross-origin isolated" value={globalThis.crossOriginIsolated ? "yes" : "no"} />
              ) : null}
            </Card>

            <AppText variant="label" color="muted" className="mt-2">
              Tables
            </AppText>
            {report.tables.map((table) => (
              <Row
                key={table.name}
                compact
                title={table.name}
                trailing={<AppText variant="field">{table.rows === 1 ? "1 row" : `${table.rows} rows`}</AppText>}
              />
            ))}

            <AppText variant="label" color="muted" className="mt-2">
              Note kept on this phone
            </AppText>
            <Card className="gap-3">
              <AppText variant="description" selectable>
                {report.note ?? "No note yet."}
              </AppText>
              <View className="flex-row flex-wrap gap-2.5">
                <Button size="small" className="grow" label="Write a new note" onPress={writeNote} />
                <Button size="small" variant="soft" className="grow" label="Remove the note" onPress={removeNote} />
              </View>
            </Card>
          </>
        ) : null}
      </ScrollView>
    </Screen>
  );
}
