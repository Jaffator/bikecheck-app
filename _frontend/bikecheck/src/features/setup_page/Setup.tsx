// A component only talks to hooks — no fetch, no URL, no manual loading state.
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { Group, Skeleton, Stack, Text } from "@mantine/core";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useBike } from "@/features/bikes/bikes.queries";
import { useIsBikeLocked } from "@/features/billing/useLockedBikes";
import { bikeTitle } from "@/features/bikes/bikeTitle";
import { lastRideDate } from "@/features/bikes/lastRideDate";
import { useBikeComponents, useUpdateBikeComponent } from "@/features/components/components.queries";
import { mountedSuspension } from "@/features/setup/dialBrand";
import { tyreNames } from "@/features/setup/tyreNames";
import { useCurrentUser } from "@/features/users/users.queries";
import type { TirePressureUnit } from "@/features/users/users.types";
import {
  useActivateSetupProfile,
  useDeleteSetupProfile,
  useSaveSetupProfile,
  useSetupProfiles,
} from "@/features/setup/setup.queries";
import type { SetupProfile } from "@/features/setup/setup.types";
import type { DialKind } from "@/features/setup/dial.types";
import {
  countSetupChanges,
  toSetupForm,
  toSetupPayload,
  type SetupFormValues,
  type SetupSuspension,
} from "@/features/setup/setupForm";
import { SetupProfileChips } from "@/features/setup/ui/SetupProfileChips";
import { SetupDesktopHeader } from "@/features/setup/ui/SetupDesktopHeader";
import { SetupHeaderSave } from "@/features/setup/ui/SetupHeaderSave";
import { SetupProfileForm, type SetupProfileFormProps } from "@/features/setup/ui/SetupProfileForm";
import { SetupProfileMenu } from "@/features/setup/ui/SetupProfileMenu";
import { SetupProfileNameDrawer } from "@/features/setup/ui/SetupProfileNameDrawer";
import { SetupProfileTabs } from "@/features/setup/ui/SetupProfileTabs";
import { SetupSaveBar } from "@/features/setup/ui/SetupSaveBar";
import { ConfirmModal } from "@/components/ConfirmModal";
import { useHeaderStore } from "@/store/store";
import { useScrollIntoViewOnFocus } from "@/hooks/useScrollIntoViewOnFocus";
import { useIsDesktop } from "@/layout/breakpoints";

// The pinned bar floats over the page, so the last field needs room to scroll clear of it.
const BAR_CLEARANCE = "5rem";
// Desktop caps the page so each card stays near a phone's width; centred like the app's narrow pages.
const DESKTOP_PAGE_MAX_WIDTH = "70rem";

// The name sheet, when it is open: naming a new profile (blank or a copy) or renaming one.
type NameSheet = { mode: "create"; copy: boolean } | { mode: "rename"; profile: SetupProfile };

// "Rider 82 kg · edited 12. 10." - the weight the numbers were set for; either half drops out when unknown.
function profileMeta(weightKg: number | null, profile: SetupProfile | null, t: TFunction): string | null {
  const parts = [
    weightKg === null ? null : t("setup.riderWeight", { weight: weightKg }),
    profile === null ? null : t("setup.lastEdited", { date: lastRideDate(profile.updated_at) }),
  ].filter((part): part is string => part !== null);
  return parts.length === 0 ? null : parts.join(" · ");
}

// The numbers one bike is ridden at, read and written through its Setup Profiles. One
// profile is read at a time; the bike shows an unsaved default when it has none yet - it
// "begins with one" as a promise of the screen, not a row (ADR 0029).
export function Setup(): ReactElement {
  const { id } = useParams<{ id: string }>();
  const bikeId = Number(id);
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation();
  const { data: bike, isLoading: bikeLoading, isError: bikeError } = useBike(bikeId);
  const isLocked = useIsBikeLocked(bikeId);
  const { data: profiles, isLoading: profilesLoading, isError: profilesError } = useSetupProfiles(bikeId);
  const { data: user } = useCurrentUser();
  // The build is read only to pick which knobs to draw; if it fails, the generic ones stand in.
  const { data: components, isLoading: componentsLoading } = useBikeComponents(bikeId);
  const save = useSaveSetupProfile();
  const remove = useDeleteSetupProfile();
  const activate = useActivateSetupProfile();
  const updateComponent = useUpdateBikeComponent();
  const setTitleSlot = useHeaderStore((state) => state.setTitleSlot);
  const setHeaderOnBack = useHeaderStore((state) => state.setOnBack);
  const setChromeHidden = useHeaderStore((state) => state.setChromeHidden);
  const isDesktop = useIsDesktop();
  // Keep focused fields above the pinned bar and keyboard.
  const formRef = useScrollIntoViewOnFocus<HTMLDivElement>("[data-fixed-footer]");

  // Only what the owner has changed. The rest is read off the profile, so a save that comes
  // back from the server is what the form goes on showing.
  const [edits, setEdits] = useState<Partial<SetupFormValues>>({});
  // Which profile is read; null falls back to the active one, or to the unsaved default.
  const [selectedId, setSelectedId] = useState<number | null>(null);
  // What waits for the owner to agree to lose their typing: leaving, or switching profile.
  const [pendingDiscard, setPendingDiscard] = useState<(() => void) | null>(null);
  const [nameSheet, setNameSheet] = useState<NameSheet | null>(null);
  const [deleting, setDeleting] = useState<SetupProfile | null>(null);

  // The account's unit; the user is always loaded behind the auth gate, bar is only a type guard.
  const unit: TirePressureUnit = user?.tire_pressure_unit ?? "bar";
  const profile =
    profiles?.find((item) => item.id === selectedId) ??
    profiles?.find((item) => item.is_active) ??
    profiles?.[0] ??
    null;
  // An Archived Bike is a frozen record: readable, and written to by nothing.
  // A Locked Bike reads the same way until Pro unlocks it.
  const readOnly = bike?.is_deleted === true || isLocked;
  const fork = mountedSuspension(components, "Fork");
  const shock = mountedSuspension(components, "Shock");

  // Single or dual adjusters is a property of the part, so the switch writes to the part and
  // holds across every profile of the bike.
  const setDual = (section: SetupSuspension, kind: DialKind, dual: boolean): void => {
    const part = section === "fork" ? fork : shock;
    if (!part) return;
    const fields = kind === "rebound" ? { dual_rebound: dual } : { dual_compression: dual };
    updateComponent.mutate({ id: part.id, bikeId, fields });
  };

  const baseline = useMemo(() => toSetupForm(profile, unit), [profile, unit]);
  const values: SetupFormValues = { ...baseline, ...edits };
  const changes = readOnly ? 0 : countSetupChanges(values, baseline);
  const dirty = changes > 0;

  // The header names the bike, not the screen: the owner is dialling in this machine.
  useEffect(() => {
    if (!bike) return;
    setTitleSlot(
      <Text fw={700} size="lg" c="text.6" lineClamp={1}>
        {bikeTitle(bike)}
      </Text>,
    );
    return () => setTitleSlot(null);
  }, [bike, setTitleSlot]);

  // Back returns to the detail the tile was tapped on; a deep link has no history to walk.
  function leave(): void {
    if (location.key === "default") {
      navigate(`/bikes/${String(bikeId)}`, { replace: true });
      return;
    }
    navigate(-1);
  }

  // Anything that would cost the owner what they typed is asked about first.
  function whenClean(action: () => void): void {
    if (dirty) {
      setPendingDiscard(() => action);
      return;
    }
    action();
  }

  // Keep the registered handler current without repeated registration.
  const backRef = useRef<() => void>(() => {});
  useEffect(() => {
    backRef.current = (): void => whenClean(leave);
  });

  // Leaving with unsaved numbers is asked about, for the header arrow and the Android
  // hardware button alike.
  useEffect(() => {
    setHeaderOnBack(() => backRef.current());
    return () => setHeaderOnBack(null);
  }, [setHeaderOnBack]);

  // Desktop draws its own taller header - breadcrumbs over the title - in place of the app's bar.
  useEffect(() => {
    if (!isDesktop) return;
    setChromeHidden(true);
    return () => setChromeHidden(false);
  }, [isDesktop, setChromeHidden]);

  function set<K extends keyof SetupFormValues>(key: K, value: SetupFormValues[K]): void {
    setEdits((current) => ({ ...current, [key]: value }));
  }

  // Reading another profile drops the edits: they were typed against this one.
  function show(profileId: number | null): void {
    setEdits({});
    setSelectedId(profileId);
  }

  // The profile being read is the one the bike is ridden at: choosing a chip says so to followers.
  function select(profileId: number): void {
    if (profileId === profile?.id) return;
    whenClean(() => {
      show(profileId);
      activate.mutate(profileId);
    });
  }

  // A new profile opens as soon as it exists, so a copy is switched to at once.
  function openCreate(copy: boolean): void {
    whenClean(() => setNameSheet({ mode: "create", copy }));
  }

  // A new profile opens as what the owner is dialling in now, so it is also what they ride.
  function onNamed(saved: SetupProfile): void {
    setNameSheet(null);
    if (nameSheet?.mode !== "create") return;
    show(saved.id);
    if (!saved.is_active) activate.mutate(saved.id);
  }

  // The neighbour takes over from a deleted profile: the older one, else the younger, else
  // the unsaved default when the last one goes (ADR 0029).
  function confirmDelete(): void {
    if (deleting === null || profiles === undefined) return;
    const index = profiles.findIndex((item) => item.id === deleting.id);
    const fallback = profiles[index - 1] ?? profiles[index + 1] ?? null;
    remove.mutate(deleting.id, {
      onSuccess: () => {
        setDeleting(null);
        show(fallback?.id ?? null);
      },
    });
  }

  // The first Save creates the profile under its default name; every later one rewrites it.
  function submit(): void {
    save.mutate(
      {
        bikeId,
        profileId: profile?.id ?? null,
        name: profile?.name ?? t("setup.defaultProfileName"),
        data: toSetupPayload(values, unit),
      },
      // The cache already holds what was saved, so dropping the edits changes nothing on screen.
      { onSuccess: (saved) => show(saved.id) },
    );
  }

  if (bikeLoading || profilesLoading || componentsLoading) {
    return (
      <Stack gap="md" px="var(--page-inset)" pt="md">
        <Skeleton h={14} w="30%" radius="sm" />
        <Skeleton h={140} radius="lg" />
        <Skeleton h={200} radius="lg" />
      </Stack>
    );
  }

  if (bikeError || !bike) {
    return (
      <Text m="md" c="red">
        {t("bikes.loadFailed")}
      </Text>
    );
  }

  if (profilesError || profiles === undefined) {
    return (
      <Text m="md" c="red">
        {t("setup.loadFailed")}
      </Text>
    );
  }

  // Everything done to profiles lives here - beginning one included.
  const profileMenu = !readOnly && (
    <SetupProfileMenu
      onCreate={() => openCreate(false)}
      hasProfile={profile !== null}
      onRename={() => profile !== null && setNameSheet({ mode: "rename", profile })}
      onDuplicate={() => openCreate(true)}
      onDelete={() => setDeleting(profile)}
    />
  );
  const formProps: SetupProfileFormProps = {
    values,
    onChange: set,
    unit,
    hasFork: bike.has_front_suspension,
    hasShock: bike.has_rear_suspension,
    fork,
    shock,
    tyreNames: tyreNames(components),
    onDualChange: setDual,
    readOnly,
  };

  return (
    <>
      {isDesktop ? (
        <Stack gap="md" px="xl" pb="xl" maw={DESKTOP_PAGE_MAX_WIDTH} mx="auto" ref={formRef}>
          <SetupDesktopHeader
            bikeId={bikeId}
            bikeName={bikeTitle(bike)}
            onLeave={(to) => whenClean(() => navigate(to))}
            actions={
              dirty && (
                <SetupHeaderSave
                  changes={changes}
                  saving={save.isPending}
                  saveFailed={save.isError}
                  onDiscard={() => setEdits({})}
                  onSave={submit}
                />
              )
            }
          />
          <SetupProfileTabs
            profiles={profiles}
            selectedId={profile?.id ?? null}
            onSelect={select}
            onCreate={readOnly ? undefined : () => openCreate(false)}
            meta={profileMeta(user?.weight_kg ?? null, profile, t)}
            menu={profileMenu}
          />
          <SetupProfileForm {...formProps} />
        </Stack>
      ) : (
        <Stack
          gap="md"
          px="var(--page-inset)"
          pt="md"
          pb={`calc(${BAR_CLEARANCE} + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 10px)))`}
          ref={formRef}
        >
          {/* Which profile this sheet is, and the others it can be switched to. It holds at the
              top of the screen while the sheet scrolls, so a profile is a tap away from anywhere
              on it. The offset is the app header's height - see AppLayout. */}
          <Group
            gap={4}
            wrap="nowrap"
            align="center"
            py={6}
            mt={-6}
            style={{
              position: "sticky",
              top: "calc(3rem + var(--safe-area-inset-top, env(safe-area-inset-top, 0px)))",
              zIndex: 2,
              backgroundColor: "var(--mantine-color-background-9)",
            }}
          >
            <SetupProfileChips profiles={profiles} selectedId={profile?.id ?? null} onSelect={select} />
            {profileMenu}
          </Group>

          <SetupProfileForm {...formProps} />
        </Stack>
      )}

      {/* Present only while there is something to save, so the page is clear the rest of the
          time. An Archived Bike takes no new numbers at all. */}
      {!readOnly && !isDesktop && (
        <SetupSaveBar visible={dirty} saving={save.isPending} saveFailed={save.isError} onSave={submit} />
      )}

      {/* Leaving or switching costs the owner what they typed, so it is asked rather than assumed. */}
      <ConfirmModal
        opened={pendingDiscard !== null}
        onCancel={() => setPendingDiscard(null)}
        onConfirm={() => {
          const action = pendingDiscard;
          setPendingDiscard(null);
          action?.();
        }}
        title={t("setup.discardTitle")}
        body={t("setup.discardBody")}
        cancelLabel={t("setup.keepEditing")}
        confirmLabel={t("setup.discard")}
      />

      <SetupProfileNameDrawer
        opened={nameSheet !== null}
        onClose={() => setNameSheet(null)}
        bikeId={bikeId}
        profile={nameSheet?.mode === "rename" ? nameSheet.profile : null}
        copySource={profile}
        copyByDefault={nameSheet?.mode === "create" && nameSheet.copy}
        onSaved={onNamed}
      />

      {/* A profile is rewritten in place with no history behind it, so deleting one is final. */}
      <ConfirmModal
        opened={deleting !== null}
        onCancel={() => {
          setDeleting(null);
          // A failure shown here belongs to this asking, not the next one.
          remove.reset();
        }}
        onConfirm={confirmDelete}
        title={t("setup.deleteTitle", { name: deleting?.name ?? "" })}
        body={t(deleting !== null && profiles.length === 1 ? "setup.deleteLastBody" : "setup.deleteBody")}
        cancelLabel={t("setup.cancel")}
        confirmLabel={t("setup.delete")}
        pending={remove.isPending}
      >
        {/* A deletion that failed leaves the dialog standing: the profile is still there. */}
        {remove.isError && (
          <Text fz={13} c="red.5">
            {t("setup.deleteFailed")}
          </Text>
        )}
      </ConfirmModal>
    </>
  );
}
