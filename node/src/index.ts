/**
 * @dock-sdk/node
 * Official TypeScript SDK for the Dock API v1 (Node.js).
 * Snake_case JSON, lowercase enum values, bare
 * resources, `{ object: 'list', data, ... }` lists.
 *
 * @example
 * ```ts
 * import { DockClient } from '@dock-sdk/node';
 *
 * const dock = new DockClient(process.env.DOCK_API_KEY!);
 *
 * const quote = await dock.quotes.create({
 *   origin:      { lat: 6.4281, lng: 3.4219 }, // Adeola Odeku St, Victoria Island
 *   destination: { lat: 6.4350, lng: 3.4719 }, // Admiralty Way, Lekki Phase 1
 *   package:     { type: 'small' },
 * });
 *
 * const delivery = await dock.deliveries.create({
 *   quote_id:    quote.id,
 *   recipient:   { name: 'Ngozi Adeyemi', phone: '+2348022000002' },
 *   origin:      { address: '12 Adeola Odeku St, VI', lat: 6.4281, lng: 3.4219,
 *                  contact_name: 'Emeka Obi', contact_phone: '+2348011000001' },
 *   destination: { address: '45 Admiralty Way, Lekki', lat: 6.4350, lng: 3.4719 },
 *   package:     { type: 'small' },
 * }, { idempotencyKey: 'ORD-12345' });
 * console.log(delivery.tracking_url);
 * ```
 */

import axios, { AxiosError, AxiosInstance } from 'axios';
import crypto from 'crypto';

export const SDK_VERSION = '3.2.1';

// ─────────────────────────────────────────────────────────────────────────────
// Enumerations
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A delivery's state (contract "Status"). `awaiting_ready`: booked with
 * `ready_for_pickup: false`, held with no rider until deliveries.markReady.
 * `at_hub` and `in_linehaul` are hub
 * to hub's (trip "hub_to_hub"): at a Dock hub at either end, and with a
 * carrier between the two states' hubs.
 */
export type DeliveryStatus =
  | 'awaiting_ready' | 'created' | 'accepted' | 'assigned' | 'picked_up' | 'en_route' | 'arriving'
  | 'attempted' | 'fallback_pending' | 'at_pod' | 'ready_for_handoff' | 'rescheduled'
  | 'completed' | 'return_pending' | 'returned' | 'cancelled' | 'failed' | 'exception'
  | 'at_hub' | 'in_linehaul';

/** one_rider: one rider, the same day. hub_to_hub: between states over 150 km, via a Dock hub in each. */
export type Trip = 'one_rider' | 'hub_to_hub';

export type PackageType = 'small' | 'medium' | 'large' | 'extra_large';
export type Environment = 'live' | 'sandbox';
export type BusinessTier = 'starter' | 'growth' | 'enterprise';
export type BusinessStatus = 'active' | 'suspended' | 'pending_verification';
export type ApiKeyStatus = 'active' | 'revoked' | 'expired';
export type InvoiceStatus = 'draft' | 'sent' | 'paid' | 'overdue' | 'void';
/** `dead`: every attempt failed; it is sent again only if Dock operations replays it. */
export type WebhookDeliveryStatus = 'pending' | 'success' | 'dead' | 'retrying';
export type WalletTransactionType = 'topup' | 'delivery_charge' | 'fee' | 'plan_fee' | 'cod_offset' | 'refund' | 'adjustment' | 'claim_compensation'
  /** The balance paid out to your bank account when the account closed, and its return if that payout failed */
  | 'withdrawal' | 'withdrawal_returned';
export type WalletTransactionStatus = 'pending' | 'completed' | 'failed';

export const API_SCOPES = {
  DELIVERIES_READ: 'deliveries:read',
  DELIVERIES_WRITE: 'deliveries:write',
  WEBHOOKS_MANAGE: 'webhooks:manage',
  ACCOUNT_READ: 'account:read',
} as const;

export type ApiScope = (typeof API_SCOPES)[keyof typeof API_SCOPES];

/** A delivery's events: `data.object` is the Delivery. */
export type DeliveryWebhookEvent =
  | 'delivery.created'
  /** A delivery booked with ready_for_pickup: false was marked ready: Dock starts finding a rider */
  | 'delivery.ready_for_pickup'
  | 'delivery.accepted'
  | 'delivery.assigned'
  | 'delivery.picked_up'
  | 'delivery.en_route'
  | 'delivery.arriving'
  | 'delivery.attempted'
  | 'delivery.fallback_required'
  | 'delivery.redirected'
  | 'delivery.at_pod'
  | 'delivery.ready_for_handoff'
  | 'delivery.rescheduled'
  | 'delivery.completed'
  /** Before pickup, the recipient moved it to another of their saved places */
  | 'delivery.destination_changed'
  /** The recipient's name or number was corrected, from the dashboard, the API or WhatsApp */
  | 'delivery.recipient_changed'
  /** At pickup, the rider found the parcel bigger than booked: package.type is the new size, charges has the difference */
  | 'delivery.resized'
  | 'delivery.return_started'
  | 'delivery.returned'
  | 'delivery.cancelled'
  | 'delivery.failed'
  | 'delivery.exception'
  /** Hub to hub: weighed in at the origin hub (at_hub) */
  | 'delivery.at_hub'
  /** Hub to hub: left the origin hub with a carrier (in_linehaul) */
  | 'delivery.linehaul_departed'
  /** Hub to hub: scanned in at the destination hub (at_hub) */
  | 'delivery.linehaul_arrived';

/**
 * Events Dock POSTs to a webhook endpoint. Only events that can fire are listed.
 * Two are not about a delivery: `delivery_link.submitted` carries a
 * DeliveryLinkSubmission, `address_session.completed` an AddressSession.
 */
export type WebhookEvent = DeliveryWebhookEvent | 'delivery_link.submitted' | 'address_session.completed';

/** An event type, or `'*'` to subscribe an endpoint to every event. */
export type WebhookSubscription = WebhookEvent | '*';

// ─────────────────────────────────────────────────────────────────────────────
// Shared shapes
// ─────────────────────────────────────────────────────────────────────────────

export interface ListResponse<T> {
  object: 'list';
  data: T[];
  total: number;
  limit: number;
  offset: number;
}

export type BulkResult<T> =
  | { index: number; success: true; data: T }
  | { index: number; success: false; order_reference?: string; error: { code: string; message: string } };

/** Bulk endpoints answer 207: one bad item does not fail the batch; check `success` per result. */
export interface BulkResponse<T> {
  object: 'bulk_result';
  results: BulkResult<T>[];
  summary: { total: number; succeeded: number; failed: number };
}

export interface RequestOptions {
  /**
   * Sent as the Idempotency-Key header. A success is replayed for 24 h; an
   * error frees the key for a corrected retry; a different body gets 422.
   */
  idempotencyKey?: string;
}

/** What the platform may do when the first attempt fails. Unknown fields are refused with 400. */
export interface CompletionPolicy {
  /** Delivery attempts before the package goes back: 1–5, default 2. */
  max_attempts?: number;
  /** Third-party Pods may hold the package: default false. */
  allow_pod?: boolean;
  /** Someone else may receive for the recipient: default false. */
  allow_authorized_recipient?: boolean;
  /** The recipient may book a redelivery: default true. */
  allow_reschedule?: boolean;
  /** How long a package is held before returning: "<n>h" or "<n>d", 1h–14d, default "72h". */
  return_after?: string;
  /** A refused package comes back ("return", the default) or is held for another attempt ("retry"). Never completed. */
  on_refusal?: 'return' | 'retry';
}

/** A recovery action the exception engine permits, as offered and as chosen. */
export type ExceptionOption =
  | { action: 'authorized_recipient' }
  | { action: 'pod'; pods: { id: string; name: string; address: string; distance_km: number }[] }
  | { action: 'reschedule' }
  | { action: 'correct_address' }
  | { action: 'drop_point'; drop_point: { id: string; type: 'pod' | 'hub'; name: string; address: string } }
  | { action: 'return' }
  | { action: 'ops_review' };

/** A departure from the happy path, the options offered and what was chosen (Delivery.exception). */
export interface DeliveryException {
  id: string;
  object: 'exception';
  kind: 'recipient_unavailable' | 'wrong_address' | 'refused' | 'pod_unavailable'
    | 'damage' | 'loss' | 'fraud_suspected' | 'stuck';
  status: 'open' | 'awaiting_recipient' | 'awaiting_business' | 'awaiting_ops' | 'resolved';
  options: ExceptionOption[];
  default_action: ExceptionOption['action'] | null;
  /** While someone is asked: the default applies after this. */
  decide_by: string | null;
  chosen_action: string | null;
  chosen_by: 'recipient' | 'business' | 'operations' | 'system' | null;
  reason: string | null;
  /** A recovery proposed and waiting on a decision, e.g. a recipient's address more than 500 m away. */
  proposal: ExceptionProposal | null;
  opened_at: string;
  resolved_at: string | null;
}

/** What a recipient (or the system) proposed, waiting for the business or Dock to decide. */
export interface ExceptionProposal {
  action: string;
  proposed_by: 'recipient' | 'system';
  /** For a proposed address: where, and how far from the original */
  destination?: { address: string; lat: number; lng: number; instructions?: string | null };
  moved_km?: number;
}


export interface Recipient {
  name: string;
  /** +234XXXXXXXXXX (0XXXXXXXXXX is accepted on requests). */
  phone: string;
}

export interface Place {
  address: string;
  lat: number;
  lng: number;
  /**
   * A destination's landmark (up to 200 characters), on a request: Dock keeps
   * it after the address, so responses show it in `address` as "address · landmark".
   */
  landmark?: string;
  instructions?: string | null;
}

/** Where the package is collected: you (the sender) and your contact. */
export interface Origin extends Place {
  contact_name: string;
  contact_phone: string;
}

export interface PackageDetails {
  type: PackageType;
  description?: string | null;
  weight_kg?: number | null;
}

/**
 * A place the customer gave Dock, by reference (docs: Dock addresses): their
 * Dock address, or a store's completed address session. Dock resolves it; a
 * Dock address sends the rider to where earlier riders actually handed over.
 */
export type SavedDestination =
  | { dock_address: string; address_session?: never }
  | { address_session: string; dock_address?: never };

// ─────────────────────────────────────────────────────────────────────────────
// Quotes — POST /v1/quotes, POST /v1/quotes/bulk
// ─────────────────────────────────────────────────────────────────────────────

export interface QuoteRequest {
  /** Coordinates, or a saved pickup's id (priced from its pin). */
  origin: { lat: number; lng: number } | { pickup_location_id: string };
  /** Coordinates, or a saved destination, priced to where the delivery will go (book with the same one). */
  destination: { lat: number; lng: number } | SavedDestination;
  /**
   * Type defaults to medium. A delivery created from the quote must use the same type.
   * `weight_kg` is required between states over 150 km (hub to hub, priced by weight);
   * the delivery must then be charged on the same weight.
   */
  package?: { type?: PackageType; weight_kg?: number };
  /** Priority dispatch and faster targets, at a higher price. Default false; the delivery must match. */
  express?: boolean;
  /**
   * dock (default): Dock's riders. own_riders: your own riders (added in the Dock dashboard), priced as Dock's
   * fee; one rider only, not express, and needs a rider of yours Dock has approved. The delivery must match.
   */
  carrier?: 'dock' | 'own_riders';
}

export interface BulkQuoteRequest extends QuoteRequest {
  /** Echoed back on a failed result so you can match it to your order. */
  order_reference?: string;
}

export interface Quote {
  /** Pass as `quote_id`. Single use, route- and package-bound; required with live keys. */
  id: string;
  object: 'quote';
  trip: Trip;
  amount: number;
  currency: 'NGN';
  distance_km: number;
  /** Minutes on the road for one rider; hub to hub, the longest of estimated_days, in minutes. */
  duration_min: number;
  express: boolean;
  /** dock: Dock's riders. own_riders: your own riders, priced as Dock's fee. */
  carrier: 'dock' | 'own_riders';
  /** base + distance + time + express = amount; express is 0 for standard. */
  breakdown: { base: number; distance: number; time: number; express: number };
  /** Hub to hub: the weight it is priced on (the greater of the weight and volumetric weight, in 0.5 kg steps). */
  charged_weight_kg?: number;
  /** Hub to hub: how many days it takes. */
  estimated_days?: { min: number; max: number };
  estimated_pickup_at: string;
  estimated_delivery_at: string;
  /** Ten minutes after issue. */
  expires_at: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Deliveries — request
// ─────────────────────────────────────────────────────────────────────────────

/** What every POST /v1/deliveries body carries, whatever its destination. */
export interface DeliveryRequestBase {
  /** Required with live keys: the id of a Quote for this route and package. */
  quote_id?: string;
  /** Must match the quote's. Default false. */
  express?: boolean;
  /** Must match the quote's: dock (default) or own_riders. */
  carrier?: 'dock' | 'own_riders';
  /** Platforms: one of your sub-merchants; the recipient sees its name as the sender. */
  sub_merchant_id?: string;
  /** Your own order id. Filterable on deliveries.list. */
  order_reference?: string;
  /** ISO-8601, any time, not in the past, at most 30 days ahead; omit for on-demand pickup. See slots.list(). */
  scheduled_pickup_at?: string;
  /**
   * false: booked and paid, but held (`awaiting_ready`) with no rider sought
   * until deliveries.markReady; cancelled and refunded if not marked ready
   * within 7 days. Default true.
   */
  ready_for_pickup?: boolean;
  /** In full, or one of your saved pickups by id. */
  origin: Origin | SavedOrigin;
  package: PackageDetails;
  completion_policy?: CompletionPolicy;
  /** A Pod from pods.nearby() for a missed delivery. Needs completion_policy.allow_pod. */
  fallback_pod_id?: string;
  /** The rider collects `amount` naira from the recipient at the door (at most 1,000,000). */
  cash_on_delivery?: { amount: number };
  /** Insures the delivery for `declared_value` naira (at most 10,000,000): 0.5% premium, at least ₦100. */
  insurance?: { declared_value: number };
}

/**
 * Body of POST /v1/deliveries (and each item of POST /v1/deliveries/bulk):
 * an address and coordinates with the recipient, or a saved destination, whose
 * recipient defaults to the customer.
 */
export type CreateDeliveryRequest =
  | (DeliveryRequestBase & { recipient: Recipient; destination: Place })
  | (DeliveryRequestBase & { recipient?: Recipient; destination: SavedDestination & { instructions?: string } });

/**
 * Cash the rider collects at the door. `remittance_amount` (once collected) is
 * what Dock pays you, after `fee` and `offset`; `fee` is null while no COD fee applies.
 */
export interface CashOnDelivery {
  amount: number;
  status: 'pending' | 'collected' | 'remitted' | 'disputed' | 'waived';
  fee: number | null;
  /** Once collected: taken from the cash to clear what your account owed (a wallet below zero), credited to your wallet. */
  offset: number | null;
  remittance_amount: number | null;
  collected_at: string | null;
  remitted_at: string | null;
}

/** Cover for the delivery's contents. */
export interface DeliveryInsurance {
  declared_value: number;
  premium: number;
  status: 'active' | 'expired' | 'claimed' | 'void';
}

/**
 * An extra trip charged on top of a delivery's price. `paid`: from the wallet
 * (or its invoice was paid); `invoiced`: on the monthly invoice; `waived`:
 * cancelled by Dock (a wallet charge is refunded).
 */
export interface DeliveryCharge {
  id: string;
  /** An extra trip, or the premium for insurance bought with the delivery */
  // weight_adjustment: hub to hub, weighed heavier at the origin hub than declared
  type: 'return' | 'failed_attempt' | 'redelivery' | 'insurance' | 'weight_adjustment';
  amount: number;
  currency: 'NGN';
  description: string;
  status: 'paid' | 'invoiced' | 'waived';
  created_at: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Runs — POST /v1/run_quotes, POST /v1/runs, GET /v1/runs/{id}
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Body of POST /v1/run_quotes: 2 to 5 drop-offs from one pickup, carried by one
 * rider. Every stop must be in the pickup's state. Dock chooses the order they
 * are visited in.
 */
export interface RunQuoteRequest {
  origin: { lat: number; lng: number } | { pickup_location_id: string };
  /** Default false; the run must match. */
  express?: boolean;
  /** dock (default) or own_riders: your own riders, Dock's fee once per stop. The run must match. */
  carrier?: 'dock' | 'own_riders';
  /** Package type defaults to medium; each stop of the run must use the same type. */
  stops: { destination: { lat: number; lng: number } | SavedDestination; package?: { type?: PackageType } }[];
}

/** One stop of a run quote: the stop as given (`index`, from 0), where Dock put it in the route, and its price. */
export interface RunQuoteStop {
  index: number;
  /** Where the rider visits it, 1 first */
  sequence: number;
  /** What this stop's delivery is charged */
  amount: number;
  /** Road km from the pickup to this stop along the route */
  distance_km: number;
  estimated_delivery_at: string;
}

export interface RunQuote {
  /** Pass as `quote_id` to runs.create, with the same stops in the same order. Single use; required with live keys. */
  id: string;
  object: 'run_quote';
  /** The sum of every stop's amount */
  amount: number;
  currency: 'NGN';
  distance_km: number;
  /** Minutes until the last stop is reached, handovers included */
  duration_min: number;
  express: boolean;
  /** Who carries the run */
  carrier: 'dock' | 'own_riders';
  stops: RunQuoteStop[];
  estimated_pickup_at: string;
  /** Ten minutes after issue. */
  expires_at: string;
}

/** A stop of POST /v1/runs: its own recipient, destination and package, cash and cover. */
export type RunStopRequest = Pick<DeliveryRequestBase, 'package' | 'cash_on_delivery' | 'insurance' | 'order_reference'> & (
  | { recipient: Recipient; destination: Place }
  | { recipient?: Recipient; destination: SavedDestination & { instructions?: string } }
);

/**
 * Body of POST /v1/runs: what the stops share, the run's own reference, and
 * the stops in the order they were quoted. Each stop is checked as a
 * POST /v1/deliveries request with the shared fields would be.
 */
export interface CreateRunRequest extends Pick<DeliveryRequestBase, 'express' | 'carrier' | 'sub_merchant_id' | 'scheduled_pickup_at' | 'ready_for_pickup' | 'origin' | 'completion_policy'> {
  /** Required with live keys: a RunQuote for these stops */
  quote_id?: string;
  /** Your reference for the run as a whole; each stop takes its own order_reference */
  order_reference?: string;
  stops: RunStopRequest[];
}

/** The deliveries of a run, in visit order (each Delivery's `run.sequence`). */
export interface Run {
  id: string;
  object: 'run';
  order_reference: string | null;
  environment: 'live' | 'sandbox';
  /** What the stops cost now: each stop's current price, cancelled stops left out */
  amount: number;
  currency: 'NGN';
  distance_km: number;
  express: boolean;
  deliveries: Delivery[];
  created_at: string;
}

/** A platform's own merchant (platform accounts only). */
// ─────────────────────────────────────────────────────────────────────────────
// Pickup locations — /v1/pickup_locations
// ─────────────────────────────────────────────────────────────────────────────

/** One of your saved pickups, such as a branch. Book from it with `origin: { pickup_location_id }`. */
export interface PickupLocation {
  id: string;
  object: 'pickup_location';
  name: string;
  address: string;
  lat: number;
  lng: number;
  /** Who hands parcels over; null means your business's own name and phone. */
  contact_name: string | null;
  contact_phone: string | null;
  /** Given to the rider on every pickup from here, unless a delivery gives its own. */
  instructions: string | null;
  /** Delivery Links collect from the default; exactly one active location is the default. */
  is_default: boolean;
  /** Archived: can't be booked from, and left out of list() unless include_archived. */
  archived: boolean;
  created_at: string;
}

export interface PickupLocationInput {
  name: string;
  address: string;
  lat: number;
  lng: number;
  contact_name?: string | null;
  contact_phone?: string | null;
  instructions?: string | null;
}

/** A pickup by reference: the location's address, pin and contact become the origin. */
export interface SavedOrigin {
  pickup_location_id: string;
  /** Replaces the location's own instructions for this delivery. */
  instructions?: string;
}

export interface SubMerchant {
  id: string;
  object: 'sub_merchant';
  name: string;
  reference: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  status: 'active' | 'suspended';
  created_at: string;
}

export interface SubMerchantInput {
  name: string;
  /** Your own id for the merchant; unique among your sub-merchants. */
  reference?: string;
  contact_email?: string;
  contact_phone?: string;
}

export interface ListDeliveriesParams {
  status?: DeliveryStatus;
  /** Dock's reference, e.g. "DL-7K4P-QX2M": any case, dashes optional, but with its DL. */
  reference?: string;
  /** Your own reference: exact match. */
  order_reference?: string;
  /** Platforms: only the deliveries booked for this sub-merchant. */
  sub_merchant_id?: string;
  /** Only the deliveries booked from this saved pickup. */
  pickup_location_id?: string;
  /** 1–100, default 20. */
  limit?: number;
  offset?: number;
}

export interface CancelDeliveryRequest {
  /** Up to 500 characters. */
  reason?: string;
}

export interface RescheduleRequest {
  /** The `starts_at` of a slot from deliveries.redeliverySlots(). */
  redelivery_at: string;
}

export interface ChangeDestinationRequest {
  destination: Place;
  /** Required with live keys: a quote from the delivery's origin to the new destination, same package type. */
  quote_id?: string;
}

/** POST /v1/deliveries/{id}/carrier/quote: what moving an own-rider delivery to Dock's riders costs now. */
export interface CarrierQuote {
  object: 'carrier_quote';
  carrier: 'dock';
  /** The delivery (or its run's waiting stops, together) with Dock's riders */
  amount: number;
  /** What it costs now: Dock's fee per stop */
  current: number;
  /** amount - current: what the switch charges */
  difference: number;
  currency: 'NGN';
  /** The deliveries that move: this one, or every waiting stop of its run */
  delivery_ids: string[];
}

/** A correction to the recipient: a new number, a new name, or both. */
export interface ChangeRecipientRequest {
  recipient: { phone?: string; name?: string };
}

// ─────────────────────────────────────────────────────────────────────────────
// Deliveries — response
// ─────────────────────────────────────────────────────────────────────────────

export interface DeliveryRider {
  name: string;
  /**
   * When Dock routes calls, Dock's number: a call to it from the delivery's pickup number reaches the rider.
   * Otherwise the rider's own number only when the rider is the business's own (carrier own_riders); null for Dock's riders.
   */
  phone: string | null;
  vehicle_type: string;
  plate_number: string;
  rating: number;
}

export interface DropPoint {
  type: 'hub' | 'pod';
  name: string;
  address: string;
}

/** Where a hub-to-hub delivery is on its way. */
export type HubToHubStage =
  | 'first_mile' | 'at_origin_hub' | 'between_hubs' | 'at_destination_hub' | 'last_mile' | 'returning';

/** A hub-to-hub delivery's route, weight and stage. */
export interface HubToHub {
  origin_hub: { name: string; address: string };
  destination_hub: { name: string; address: string };
  /** The weight it is priced on. */
  charged_weight_kg: number;
  /** Weighed at the origin hub; null before. A heavier parcel is charged the difference (a weight_adjustment charge). */
  measured_weight_kg: number | null;
  estimated_days: { min: number; max: number };
  /** Null once completed, returned, cancelled or failed. */
  stage: HubToHubStage | null;
}

/** The Delivery object, in responses and webhook payloads alike. */
export interface Delivery {
  id: string;
  object: 'delivery';
  /** Dock's reference, e.g. "DL-7K4P-QX2M": on every delivery, unique, never changes. What the recipient and Dock's support quote. */
  reference: string;
  /** Your own reference, if you gave one. */
  order_reference: string | null;
  status: DeliveryStatus;
  environment: Environment;

  recipient: Recipient;
  origin: Origin;
  destination: Place;
  /** The customer's Dock address it was booked to; null for any other destination */
  dock_address: string | null;
  /** The saved pickup it was booked from (GET /v1/pickup_locations/{id}); null for an origin given in full */
  pickup_location_id: string | null;
  package: Required<PackageDetails>;

  completion_policy: Required<CompletionPolicy>;
  attempt_count: number;

  /** You are the sender: give this code to the rider at pickup. */
  pickup_code: string | null;
  /** While return_pending: give this code to the rider handing the package back. */
  return_code: string | null;
  tracking_url: string;

  pricing: { amount: number; currency: 'NGN'; distance_km: number; duration_min: number };
  /** Priority dispatch and faster targets (priced in). */
  express: boolean;
  trip: Trip;
  /** Hub to hub only; null for one rider. */
  hub_to_hub: HubToHub | null;
  /** dock: Dock's riders carry it. own_riders: your own riders do, priced as Dock's fee. */
  carrier: 'dock' | 'own_riders';
  /** A stop of a multi-stop run (runs.create): the run, and where in the route this stop is (1 first). Null otherwise. */
  run: { id: string; sequence: number } | null;
  /** Null before assignment and while the package is at a drop point. */
  rider: DeliveryRider | null;

  /** The Pod chosen in advance for a missed delivery. */
  fallback_pod: { id: string; name: string; address: string } | null;
  /** After a failed attempt: where the package is, or is going. */
  drop_point: DropPoint | null;
  /** While held at a drop point: when an unclaimed package goes back. */
  hold_until: string | null;
  redelivery_at: string | null;

  scheduled_pickup_at: string | null;
  /** When you marked a delivery booked with ready_for_pickup: false ready; null while held, or when booked ready. */
  ready_for_pickup_at: string | null;
  /** While awaiting_ready: when it is cancelled and refunded if not marked ready; null otherwise. */
  ready_deadline: string | null;
  estimated_pickup_at: string | null;
  estimated_delivery_at: string | null;
  picked_up_at: string | null;
  completed_at: string | null;
  /** Until when cancel will succeed; null once it cannot. */
  cancellable_until: string | null;
  /** Null unless created with cash_on_delivery. */
  cash_on_delivery: CashOnDelivery | null;
  /** Null unless created with insurance. */
  insurance: DeliveryInsurance | null;
  /** Extra trips charged on top of the price: a failed attempt the recipient caused, a return, a redelivery. */
  charges: DeliveryCharge[];
  /** Platforms: the sub-merchant it was booked for; null otherwise. */
  sub_merchant: { id: string; name: string; reference: string | null } | null;
  /** The latest exception, open or resolved; null while the delivery has stayed on the happy path. */
  exception: DeliveryException | null;
  /** Address validation at creation: a warning (never blocking), or null. */
  address_warning: string | null;
  created_at: string;
  updated_at: string;
}

export type CustodyParty = 'sender' | 'rider' | 'pod' | 'hub' | 'recipient';

/** A place as a timeline change records it. */
export interface TimelinePlace {
  address: string;
  lat: number;
  lng: number;
}

/**
 * What a timeline event changed, discriminated on `type`. A status change
 * moves the delivery to a new status; the others change it while its status
 * stays the same.
 */
export type DeliveryChange =
  | { type: 'status_changed'; changes: null }
  | {
      type: 'destination_changed';
      changes: {
        destination: { from: TimelinePlace; to: TimelinePlace };
        price: { from: number; to: number; currency: 'NGN' };
        /** The fallback Pod was not near the new destination and was removed. */
        fallback_pod_cleared: boolean;
      };
    }
  | { type: 'redelivery_moved'; changes: { redelivery_at: { from: string; to: string } } }
  | {
      /** The Pod chosen in advance for a missed delivery could not take it; it went elsewhere. */
      type: 'fallback_pod_unavailable';
      changes: {
        chosen_pod: { id: string; name: string };
        drop_point: { type: 'pod' | 'hub'; name: string; address: string };
      };
    }
  | {
      /** Before the deposit, the package was sent to another drop point. */
      type: 'drop_point_changed';
      changes: {
        drop_point: {
          from: { type: 'pod' | 'hub'; name: string; address: string };
          to: { type: 'pod' | 'hub'; name: string; address: string };
        };
        chosen_by: 'recipient' | 'operations' | 'system';
      };
    }
  | {
      /** Moved from your own riders to Dock's before any rider accepted it, at Dock's price. */
      type: 'carrier_changed';
      changes: {
        carrier: { from: 'dock' | 'own_riders'; to: 'dock' | 'own_riders' };
        price: { from: number; to: number; currency: 'NGN' };
      };
    }
  | {
      /** The business corrected the recipient's name or number. */
      type: 'recipient_changed';
      changes: {
        recipient: {
          from: { name: string | null; phone: string | null };
          to: { name: string | null; phone: string | null };
        };
        /** The delivery code had already been sent to the old number: a new one went to the new number. */
        delivery_code_reissued: boolean;
      };
    };

export type DeliveryTimelineEvent = {
  id: string;
  from_status: DeliveryStatus | null;
  status: DeliveryStatus;
  actor: 'system' | 'business' | 'customer' | 'rider' | 'pod' | 'recipient' | 'operations';
  /**
   * Who in your business acted, when it was a person on the Dock dashboard:
   * the owner, or a team member by name. null for the API, the WhatsApp
   * assistant and everyone outside your business.
   */
  by: { type: 'owner' } | { type: 'member'; name: string } | null;
  reason: string | null;
  occurred_at: string;
} & DeliveryChange;

/** GET /v1/deliveries/{id}/events: state changes and custody, oldest first. */
export interface DeliveryTimeline {
  object: 'delivery_timeline';
  delivery_id: string;
  status: DeliveryStatus;
  events: DeliveryTimelineEvent[];
  custody: {
    id: string;
    from: CustodyParty;
    to: CustodyParty;
    occurred_at: string;
  }[];
}

/**
 * GET /v1/deliveries/{id}/proof: how the delivery ended and the evidence for
 * it. Final fields are null until it is completed or returned; custody and
 * attempts are always the full record so far.
 */
export interface DeliveryProofBundle {
  object: 'delivery_proof';
  delivery_id: string;
  status: DeliveryStatus;
  outcome: 'completed' | 'returned' | null;
  handed_over_at: string | null;
  received_by: {
    type: 'recipient' | 'authorized_recipient' | 'drop_point_collection' | 'sender';
    name: string | null;
    relationship: string | null;
  } | null;
  verification: {
    method: 'delivery_code' | 'return_code' | 'authorized_recipient' | 'none';
    verified: boolean;
  } | null;
  /** A signed link, fresh on each call; fetch the proof again once it expires. */
  photo: { url: string; expires_at: string } | null;
  /** The signature image, as a data URL, when one was captured. */
  signature: string | null;
  location: { lat: number; lng: number } | null;
  /** Who made the final handover; null when a Pod handed it over. */
  rider: { name: string } | null;
  custody: {
    from: CustodyParty;
    to: CustodyParty;
    occurred_at: string;
    location: { lat: number; lng: number } | null;
    code_verified: boolean;
    photo: boolean;
  }[];
  attempts: {
    attempt_number: number;
    reason: 'not_home' | 'wrong_address' | 'refused_delivery' | 'security_restriction' | 'business_closed' | 'other';
    notes: string | null;
    occurred_at: string;
  }[];
}

/** A redelivery window deliveries.reschedule() accepts (pass its starts_at). */
export interface RedeliverySlot {
  object: 'redelivery_slot';
  starts_at: string;
  ends_at: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Address sessions and Dock addresses — /v1/address_sessions, /v1/dock_addresses
// ─────────────────────────────────────────────────────────────────────────────

/** Body of POST /v1/address_sessions. Every field is optional. */
export interface CreateAddressSessionRequest {
  /** Your order id, echoed back on the session. */
  order_reference?: string;
  /** Where the customer goes back to, with `?address_session=<id>`: https (http://localhost with a sandbox key). */
  return_url?: string;
  /** The customer's number, if you have it: filled in for them. */
  phone?: string;
}

/**
 * A customer's address step on Dock's page: send them to `url` (a redirect or a
 * pop-up), then read the address here and book with
 * `destination: { address_session: id }`.
 */
export interface AddressSession {
  id: string;
  object: 'address_session';
  /** `open` for an hour; `completed` is bookable for 30 days; then `expired`. */
  status: 'open' | 'completed' | 'expired';
  livemode: boolean;
  order_reference: string | null;
  /** The customer's page. */
  url: string;
  return_url: string | null;
  /** Once completed. */
  recipient: { name: string; phone: string; phone_verified: boolean } | null;
  destination: { address: string; landmark: string; instructions: string | null; lat: number; lng: number } | null;
  /** The customer's Dock address, if they used or saved one; null for a place for this order only. */
  dock_address: string | null;
  expires_at: string;
  completed_at: string | null;
  created_at: string;
}

/**
 * What the session's page posts to your page when it ran in a pop-up
 * (`window.opener.postMessage`), before it closes. Read the session with
 * your key: the id alone reveals nothing.
 */
export interface AddressSessionCompletedMessage {
  type: 'dock.address_session.completed';
  id: string;
}

/** Body of POST /v1/address_requests. */
export interface CreateAddressRequestRequest {
  /** The customer's Nigerian mobile number, in any common form: `08022000002`, `+2348022000002`. */
  phone: string;
}

/**
 * Asking a customer for their address by phone number: Dock texts them your
 * Delivery Link, and their address arrives as `delivery_link.submitted` when
 * they send it. The answer is the same whether or not anything is saved
 * under the number. Refusals (429 `limit_reached`, 403
 * `account_pending_verification`) carry `link_url` in
 * `DockApiError.details`, so you can send the link yourself.
 */
export interface AddressRequest {
  object: 'address_request';
  /**
   * `texted` (201); `already_asked`: you asked this number in the last 24
   * hours, so it wasn't texted again; `sandbox`: sandbox keys never text.
   */
  status: 'texted' | 'already_asked' | 'sandbox';
  /** The number, as +234…. */
  phone: string;
  livemode: boolean;
  /** Your Delivery Link in the key's mode: the link the customer was sent, or can be. */
  link_url: string;
}

/** A customer's place saved under their phone number, once they've sent it to you. */
export interface DockAddress {
  object: 'dock_address';
  code: string;
  livemode: boolean;
  name: string;
  phone: string;
  address: string;
  landmark: string;
  instructions: string | null;
  /** Where the customer placed it. */
  pin: { lat: number; lng: number };
  /** Where riders actually hand over, once they have; null until then. */
  drop_point: { lat: number; lng: number } | null;
  /** What deliveries to it showed. */
  record: {
    deliveries_completed: number;
    drop_point_confirmations: number;
    failed_attempts: number;
    wrong_address_attempts: number;
    last_delivered_at: string | null;
  };
}

/** An address a customer sent through your Delivery Link, as `delivery_link.submitted` carries it. */
export interface DeliveryLinkSubmission {
  object: 'delivery_link_submission';
  id: string;
  status: 'new' | 'booked' | 'archived';
  livemode: boolean;
  recipient: { name: string; phone: string; phone_verified: boolean };
  destination: { address: string; landmark: string; instructions: string | null; lat: number; lng: number };
  /** The customer's words to match it to an order. */
  buyer_note: string | null;
  /** The customer's Dock address it came from or was saved as. */
  dock_address: string | null;
  /** The delivery booked from it, once booked. */
  delivery_id: string | null;
  created_at: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Pods — GET /v1/pods/nearby
// ─────────────────────────────────────────────────────────────────────────────

export interface NearbyPodsParams {
  lat: number;
  lng: number;
  /** Defaults to medium. Pods that cannot take this size are left out. */
  package_type?: PackageType;
  /** Search radius in km. */
  radius_km?: number;
  /** ISO-8601. Judge opening hours at this time (e.g. the quote's estimated_delivery_at). Defaults to now. */
  at?: string;
}

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export interface NearbyPod {
  id: string;
  object: 'pod';
  name: string;
  address: string;
  lat: number;
  lng: number;
  distance_km: number;
  /** Weekly hours, Lagos time; a missing day is closed. Null: always open. */
  opening_hours: Partial<Record<Weekday, [string, string]>> | null;
  /** Largest package it takes; null means any. */
  max_package_type: PackageType | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Metrics — GET /v1/metrics
// ─────────────────────────────────────────────────────────────────────────────

/** Both ISO-8601 date-times. `to` defaults to now, `from` to 30 days before `to`; at most 366 days apart. */
export interface MetricsParams {
  from?: string;
  to?: string;
}

/**
 * GET /v1/metrics: completion metrics for the deliveries created in a
 * period, in the key's environment. Rates are 0–1, or null with nothing to
 * measure yet. Resolved = completed + returned + failed; cancellations are
 * the sender's choice and are not counted against completion.
 */
export interface DeliveryMetrics {
  object: 'delivery_metrics';
  period: { from: string; to: string };
  environment: Environment;
  volume: {
    created: number;
    cancelled: number;
    in_progress: number;
    resolved: number;
    completed: number;
    returned: number;
    failed: number;
  };
  /** North star: completed / resolved. */
  completion_rate: number | null;
  /** Completed without a failed attempt, of resolved. */
  first_attempt_completion_rate: number | null;
  /** Completed, of resolved deliveries that had a failed attempt. */
  exception_recovery_rate: number | null;
  return_rate: number | null;
  /** Cancelled, of created. */
  cancellation_rate: number | null;
  /** How completed deliveries reached the recipient. */
  completed_via: { door: number; authorized_recipient: number; drop_point: number };
  /** From creation to completion. */
  completion_time_minutes: { median: number | null; p90: number | null };
  /** What resolved deliveries cost, per completed one (NGN). */
  price_per_completed_delivery: number | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Reference data — GET /v1/pricing, GET /v1/service_areas, GET /v1/slots, POST /v1/address/validate

/**
 * A state Dock delivers in, all of it (GET /v1/service_areas). A trip inside
 * one state is served at any distance; between two states, up to 150 km by road.
 */
export interface ServiceArea {
  object: 'service_area';
  kind: 'state';
  /** The state's name: "Federal Capital Territory" */
  name: string;
  /** What it is called in messages: "Abuja" */
  label: string;
  /** @deprecated A circle around the state's bounding box; it does not say where Dock delivers. To be removed. */
  center: { lat: number; lng: number };
  /** @deprecated See `center`. To be removed. */
  radius_km: number;
}
// ─────────────────────────────────────────────────────────────────────────────

export interface PricingMatrix {
  object: 'pricing';
  currency: string;
  timezone: string;
  /** Every delivery is priced by quotes.create, for its route and package: there are no published rates. */
  note: string;
  package_types: Array<{
    type: PackageType;
    label: string;
    description: string;
    max_weight_kg: number | null;
  }>;
  /** Pass express: true to quotes and deliveries: faster targets, at amount × (1 + uplift). */
  express: { uplift: number; pickup_target_minutes: number; delivery_target_hours: number; note: string };
  /** There is no surge pricing; kept for compatibility, always inactive with multipliers of 1. */
  surge: {
    active: boolean;
    current_multiplier: number;
    peak_multiplier: number;
    peak_windows: string[];
    note: string;
  };
  tiers: Array<{
    tier: BusinessTier;
    label: string;
    /**
     * Naira a month; null when negotiated (Enterprise), or for a plan priced in dollars
     * when no exchange rate has been published in the last 48 hours.
     */
    monthly_fee: number | null;
    /** A plan priced in dollars (Growth): its price a month, charged in naira at exchange_rate. Null otherwise. */
    monthly_fee_usd: number | null;
    /** Live deliveries a month. */
    monthly_limit: number | null;
    /** Always 0: there are no volume discounts. */
    volume_discount: number;
    features: string[];
  }>;
  /** Present when the request carried a valid API key. */
  your_tier?: {
    tier: BusinessTier;
    /** Always 0. */
    discount: number;
    /** Your plan's fee in naira a month (negotiated, for Enterprise); null as for tiers[].monthly_fee. */
    monthly_fee: number | null;
    /** Your plan's price in dollars a month, when it is priced in dollars; null otherwise. */
    monthly_fee_usd: number | null;
    /** Whether Dock agreed rates with your account: they show in your quotes. */
    agreed_rates: boolean;
    monthly_used: number;
    monthly_limit: number | null;
    remaining_this_month: number | null;
  };
  /** The dollar rate plans priced in dollars are charged at; null when none was published in the last 48 hours. */
  exchange_rate: { from: 'USD'; to: 'NGN'; rate: number; published_at: string; source: string } | null;
}

/** A pickup window for scheduled_pickup_at. */
export interface PickupSlot {
  /** ISO start time. Pass as scheduled_pickup_at. */
  id: string;
  /** YYYY-MM-DD */
  date: string;
  /** e.g. "2:00 PM – 4:00 PM WAT"; windows run around the clock */
  label: string;
  starts_at: string;
  ends_at: string;
  available: boolean;
}

export interface PickupSlotList {
  object: 'list';
  data: PickupSlot[];
  timezone: string;
}

export interface ValidateAddressRequest {
  address: string;
  /** Give lat and lng together, or neither. */
  lat?: number;
  lng?: number;
}

export interface AddressValidation {
  object: 'address_validation';
  valid: boolean;
  resolved_address: string | null;
  lat: number | null;
  lng: number | null;
  /** Always null: kept for compatibility. */
  landmark: string | null;
  /** Always null: kept for compatibility. */
  lga: string | null;
  /** Set when the address could not be found on the map. */
  warning: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Account, keys, webhooks, invoices, wallet
// ─────────────────────────────────────────────────────────────────────────────

export interface Business {
  id: string;
  object: 'business';
  name: string;
  email: string;
  phone: string | null;
  tier: BusinessTier;
  status: BusinessStatus;
  monthly_volume: number;
  monthly_limit: number;
  sandbox_enabled: boolean;
  created_at: string;
  /** Its CAC registration, once it has activated (only registered businesses go live) */
  registration: {
    type: 'business_name' | 'company';
    number: string;
    registered_name: string | null;
    category: string | null;
    /** "pharmacy" or "food": goods that need a licence */
    restricted: string | null;
  } | null;
  /** What it can do now, and what's still needed */
  capabilities: {
    /** Booking real deliveries: pending while Dock reviews its activation */
    live_deliveries: { status: 'active' | 'pending' | 'inactive'; requirements: { code: string; description: string }[] };
    /** Being paid its cash on delivery: paused while held (e.g. a new business's first days) */
    payouts: { status: 'active' | 'paused' | 'inactive'; reason: { code: string; description: string; until: string | null } | null };
  };
  /** What Dock asked of it, by when: overdue pauses payouts (deliveries carry on) */
  requirements: { id: string; description: string; document_kind: string | null; due_at: string; overdue: boolean }[];
}

export interface Usage {
  object: 'usage';
  /** Deliveries created this calendar month. */
  this_month: number;
  monthly_limit: number;
  /** Deliveries created all time. */
  total: number;
  tier: BusinessTier | null;
  period_start: string;
  period_end: string;
}

export interface ApiKey {
  id: string;
  object: 'api_key';
  name: string;
  /** The first characters of the key, for display. */
  key_prefix: string;
  environment: Environment;
  scopes: ApiScope[];
  status: ApiKeyStatus;
  last_used_at: string | null;
  expires_at: string | null;
  created_at: string;
}

/** Returned once by keys.create: the only time the full key is shown. */
export interface CreatedApiKey extends ApiKey {
  raw_key: string;
  warning: string;
}

export interface CreateApiKeyRequest {
  name: string;
  /** Must be the calling key's environment, which is the default. */
  environment?: Environment;
  /** Only scopes the calling key holds. Defaults to those of deliveries:read, deliveries:write, account:read it holds. */
  scopes?: ApiScope[];
  /** A future ISO-8601 date-time. */
  expires_at?: string;
}

export interface WebhookEndpoint {
  id: string;
  object: 'webhook_endpoint';
  /** The mode of the key that registered it: it receives only this mode's events. */
  environment: 'sandbox' | 'live';
  url: string;
  events: WebhookSubscription[];
  description: string | null;
  is_active: boolean;
  success_count: number;
  failure_count: number;
  created_at: string;
  updated_at: string;
}

/** Returned once by webhooks.create: the only time the signing secret is shown. */
export interface CreatedWebhookEndpoint extends WebhookEndpoint {
  /** `whsec_…` — store it; use it with verifyWebhookSignature / parseWebhookEvent. */
  signing_secret: string;
  warning: string;
}

export interface CreateWebhookRequest {
  /** http(s) URL. */
  url: string;
  /** Non-empty. Use ['*'] for every event. */
  events: WebhookSubscription[];
  description?: string;
}

export interface UpdateWebhookRequest {
  url?: string;
  events?: WebhookSubscription[];
  description?: string | null;
  is_active?: boolean;
}

/** One attempt log entry of an event sent to an endpoint. */
export interface WebhookDelivery {
  id: string;
  object: 'webhook_delivery';
  type: string;
  delivery_id: string | null;
  status: WebhookDeliveryStatus;
  attempts: number;
  last_attempt_at: string | null;
  next_retry_at: string | null;
  response_status: number | null;
  response_body: string | null;
  error_message: string | null;
  created_at: string;
}

export interface ListWebhookDeliveriesParams {
  status?: WebhookDeliveryStatus;
  /** 1–200, default 50. */
  limit?: number;
  offset?: number;
}

/** The envelope Dock POSTs to your webhook endpoint, for one kind of event and object. */
export interface WebhookEnvelope<E extends WebhookEvent, O> {
  /** Unique per event: use it to ignore duplicates. */
  id: string;
  type: E;
  api_version: string;
  created_at: string;
  data: { object: O };
}

/** Any event Dock sends; narrow on `type` (or with isDeliveryEvent) to read its object. */
export type WebhookPayload =
  | WebhookEnvelope<DeliveryWebhookEvent, Delivery>
  | WebhookEnvelope<'delivery_link.submitted', DeliveryLinkSubmission>
  | WebhookEnvelope<'address_session.completed', AddressSession>;

/** Whether an event is a delivery's, so `data.object` is the Delivery. */
export function isDeliveryEvent(event: WebhookPayload): event is WebhookEnvelope<DeliveryWebhookEvent, Delivery> {
  return event.type.startsWith('delivery.');
}

export interface WebhookEventInfo {
  type: WebhookEvent;
  /** The delivery status the event fires on; null for the events that aren't a delivery's. */
  status: DeliveryStatus | null;
  description: string;
  example: WebhookPayload;
}

export interface WebhookEventCatalogue {
  object: 'list';
  data: WebhookEventInfo[];
  api_version: string;
}

export interface Invoice {
  id: string;
  object: 'invoice';
  /** e.g. "2026-09" */
  period: string;
  period_start: string;
  period_end: string;
  delivery_count: number;
  subtotal: number;
  total: number;
  currency: string;
  status: InvoiceStatus;
  due_at: string;
  paid_at: string | null;
  created_at: string;
}

/** invoices.get: the invoice with its line items. */
export interface InvoiceWithItems extends Invoice {
  items: Array<{ id: string; delivery_id: string; description: string; amount: number }>;
}

export interface WalletTransaction {
  id: string;
  object: 'wallet_transaction';
  type: WalletTransactionType;
  amount: number;
  balance_before: number;
  balance_after: number;
  description: string;
  reference: string | null;
  delivery_id: string | null;
  status: WalletTransactionStatus;
  created_at: string;
}

export interface Wallet {
  object: 'wallet';
  balance: number;
  currency: string;
  /** The 10 most recent transactions. */
  recent_transactions: WalletTransaction[];
}

export interface WalletBalance {
  object: 'wallet_balance';
  balance: number;
  currency: string;
}

export interface ListWalletTransactionsParams {
  type?: WalletTransactionType;
  /** 1–200, default 50. */
  limit?: number;
  offset?: number;
}

export interface WalletTopUp {
  object: 'wallet_topup';
  /** Send the payer here to complete payment. */
  authorization_url: string;
  access_code: string;
  reference: string;
  amount: number;
  currency: 'NGN';
  message: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Resources
// ─────────────────────────────────────────────────────────────────────────────

const path = (...segments: string[]) => segments.map(encodeURIComponent).join('/');

function idempotencyHeaders(options: RequestOptions): Record<string, string> {
  return options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {};
}

async function getBytes(http: AxiosInstance, url: string): Promise<Buffer> {
  const { data } = await http.get<ArrayBuffer>(url, { responseType: 'arraybuffer' });
  return Buffer.from(data);
}

/** `dock.quotes` */
export class QuotesResource {
  /** @internal */
  constructor(private readonly http: AxiosInstance) {}

  /** POST /v1/quotes — price one delivery. Pass the returned `id` as `quote_id`. */
  async create(params: QuoteRequest): Promise<Quote> {
    const { data } = await this.http.post<Quote>('/quotes', params);
    return data;
  }

  /** POST /v1/quotes/bulk — up to 100 quotes, each priced independently. */
  async createBulk(quotes: BulkQuoteRequest[]): Promise<BulkResponse<Quote>> {
    const { data } = await this.http.post<BulkResponse<Quote>>('/quotes/bulk', { quotes });
    return data;
  }
}

/** `dock.deliveries` */
/** `dock.runs`: multi-stop runs, up to 5 drop-offs from one pickup with one rider. */
export class RunsResource {
  /** @internal */
  constructor(private readonly http: AxiosInstance) {}

  /** POST /v1/run_quotes — price a run; the stops come back in the order the rider visits them. */
  async quote(params: RunQuoteRequest): Promise<RunQuote> {
    const { data } = await this.http.post<RunQuote>('/run_quotes', params);
    return data;
  }

  /** POST /v1/runs — book a run: one delivery per stop, offered to one rider as one job. */
  async create(params: CreateRunRequest, options: RequestOptions = {}): Promise<Run> {
    const { data } = await this.http.post<Run>('/runs', params, { headers: idempotencyHeaders(options) });
    return data;
  }

  /** GET /v1/runs/{id} */
  async get(id: string): Promise<Run> {
    const { data } = await this.http.get<Run>(`/runs/${encodeURIComponent(id)}`);
    return data;
  }
}

export class DeliveriesResource {
  /** @internal */
  constructor(private readonly http: AxiosInstance) {}

  /** POST /v1/deliveries — create a delivery and begin dispatch. */
  async create(params: CreateDeliveryRequest, options: RequestOptions = {}): Promise<Delivery> {
    const { data } = await this.http.post<Delivery>('/deliveries', params, { headers: idempotencyHeaders(options) });
    return data;
  }

  /**
   * POST /v1/deliveries/bulk — up to 100 deliveries, created one at a time;
   * a failed item does not block the rest.
   */
  async createBulk(deliveries: CreateDeliveryRequest[], options: RequestOptions = {}): Promise<BulkResponse<Delivery>> {
    const { data } = await this.http.post<BulkResponse<Delivery>>(
      '/deliveries/bulk',
      { deliveries },
      { headers: idempotencyHeaders(options) },
    );
    return data;
  }

  /** GET /v1/deliveries — newest first, in the key's environment. */
  async list(params: ListDeliveriesParams = {}): Promise<ListResponse<Delivery>> {
    const { data } = await this.http.get<ListResponse<Delivery>>('/deliveries', { params });
    return data;
  }

  /** GET /v1/deliveries/{id} */
  async get(id: string): Promise<Delivery> {
    const { data } = await this.http.get<Delivery>(`/deliveries/${path(id)}`);
    return data;
  }

  /**
   * POST /v1/deliveries/{id}/ready — the parcel of a delivery booked with
   * `ready_for_pickup: false` is ready: Dock starts finding a rider (with a
   * later `scheduled_pickup_at`, shortly before that time), and
   * `delivery.ready_for_pickup` is sent. A run's stops are marked ready
   * together. Calling it again returns the delivery unchanged. Throws 409
   * `not_awaiting_ready` for one booked ready, or cancelled while it waited.
   */
  async markReady(id: string): Promise<Delivery> {
    const { data } = await this.http.post<Delivery>(`/deliveries/${path(id)}/ready`, {});
    return data;
  }

  /**
   * POST /v1/deliveries/{id}/cancel — while `awaiting_ready`, `created` or `accepted`; a
   * wallet-paid delivery is refunded in full. Otherwise throws 409 `cannot_cancel`.
   */
  async cancel(id: string, params: CancelDeliveryRequest = {}): Promise<Delivery> {
    const { data } = await this.http.post<Delivery>(`/deliveries/${path(id)}/cancel`, params);
    return data;
  }

  /**
   * POST /v1/test/deliveries/{id}/advance — sandbox keys only. Moves a sandbox
   * delivery as a rider would, firing the webhooks production sends:
   * `next` (default), `complete`, `fail_attempt` (with `reason`) or `return`.
   */
  async advanceTest(
    id: string,
    params: { action?: 'next' | 'complete' | 'fail_attempt' | 'return'; reason?: 'not_home' | 'wrong_address' | 'refused' } = {},
  ): Promise<Delivery> {
    const { data } = await this.http.post<Delivery>(`/test/deliveries/${path(id)}/advance`, params);
    return data;
  }

  /** GET /v1/deliveries/{id}/events — lifecycle events and custody chain. */
  async events(id: string): Promise<DeliveryTimeline> {
    const { data } = await this.http.get<DeliveryTimeline>(`/deliveries/${path(id)}/events`);
    return data;
  }

  /** GET /v1/deliveries/{id}/proof — proof of completion (or return) and custody chain. */
  async proof(id: string): Promise<DeliveryProofBundle> {
    const { data } = await this.http.get<DeliveryProofBundle>(`/deliveries/${path(id)}/proof`);
    return data;
  }

  /** GET /v1/deliveries/{id}/label — the waybill PDF bytes. */
  async label(id: string): Promise<Buffer> {
    return getBytes(this.http, `/deliveries/${path(id)}/label`);
  }

  /** GET /v1/deliveries/{id}/redelivery_slots — what reschedule accepts now; empty when it is not permitted. */
  async redeliverySlots(id: string): Promise<ListResponse<RedeliverySlot>> {
    const { data } = await this.http.get<ListResponse<RedeliverySlot>>(`/deliveries/${path(id)}/redelivery_slots`);
    return data;
  }

  /**
   * POST /v1/deliveries/{id}/reschedule — book or move the redelivery of a
   * package waiting at a drop point. Throws 409 `not_reschedulable`, or 422
   * `invalid_slot` with `details.available_slots`.
   */
  async reschedule(id: string, params: RescheduleRequest, options: RequestOptions = {}): Promise<Delivery> {
    const { data } = await this.http.post<Delivery>(
      `/deliveries/${path(id)}/reschedule`,
      params,
      { headers: idempotencyHeaders(options) },
    );
    return data;
  }

  /**
   * POST /v1/deliveries/{id}/destination — send the delivery to a new address,
   * until pickup. Throws 402 `insufficient_funds` or 409 `destination_locked`.
   */
  async changeDestination(id: string, params: ChangeDestinationRequest, options: RequestOptions = {}): Promise<Delivery> {
    const { data } = await this.http.post<Delivery>(
      `/deliveries/${path(id)}/destination`,
      params,
      { headers: idempotencyHeaders(options) },
    );
    return data;
  }

  /**
   * POST /v1/deliveries/{id}/recipient — correct a wrong number or name while
   * the package can still reach them. The new number is texted the tracking
   * link and, once the package is moving, a new delivery code. Throws 409
   * `recipient_locked` or `recipient_change_limit` (3 corrections).
   */
  /** POST /v1/deliveries/{id}/carrier/quote — what moving an own-rider delivery to Dock's riders costs now. */
  async carrierQuote(id: string): Promise<CarrierQuote> {
    const { data } = await this.http.post<CarrierQuote>(`/deliveries/${path(id)}/carrier/quote`, {});
    return data;
  }

  /**
   * POST /v1/deliveries/{id}/carrier — move an own-rider delivery none of your
   * riders has accepted (with the rest of its run) to Dock's riders.
   * `expected_amount` is the quote's amount, required with live keys. Throws
   * 402 `insufficient_funds`, 409 `price_changed` or `carrier_locked`.
   */
  async switchToDock(id: string, params: { expected_amount?: number } = {}, options: RequestOptions = {}): Promise<Delivery> {
    const { data } = await this.http.post<Delivery>(
      `/deliveries/${path(id)}/carrier`,
      { carrier: 'dock', ...params },
      { headers: idempotencyHeaders(options) },
    );
    return data;
  }

  async changeRecipient(id: string, params: ChangeRecipientRequest, options: RequestOptions = {}): Promise<Delivery> {
    const { data } = await this.http.post<Delivery>(
      `/deliveries/${path(id)}/recipient`,
      params,
      { headers: idempotencyHeaders(options) },
    );
    return data;
  }
}

/** `dock.pods` */
export class PodsResource {
  /** @internal */
  constructor(private readonly http: AxiosInstance) {}

  /**
   * GET /v1/pods/nearby — eligible fallback Pods, nearest first. Pass an `id`
   * as `fallback_pod_id` together with `completion_policy.allow_pod: true`.
   */
  async nearby(params: NearbyPodsParams): Promise<ListResponse<NearbyPod>> {
    const { data } = await this.http.get<ListResponse<NearbyPod>>('/pods/nearby', { params });
    return data;
  }
}

/**
 * `dock.pickupLocations` — your saved pickups (branches, warehouses). Book
 * from one with `origin: { pickup_location_id }`; deliveries.list() filters
 * by `pickup_location_id`.
 */
export class PickupLocationsResource {
  /** @internal */
  constructor(private readonly http: AxiosInstance) {}

  async create(input: PickupLocationInput): Promise<PickupLocation> {
    const { data } = await this.http.post<PickupLocation>('/pickup_locations', input);
    return data;
  }

  async list(params: { include_archived?: boolean } = {}): Promise<{ object: 'list'; data: PickupLocation[] }> {
    const { data } = await this.http.get<{ object: 'list'; data: PickupLocation[] }>('/pickup_locations', { params });
    return data;
  }

  async retrieve(id: string): Promise<PickupLocation> {
    const { data } = await this.http.get<PickupLocation>(`/pickup_locations/${encodeURIComponent(id)}`);
    return data;
  }

  /** Changes its details; deliveries already booked keep what they copied. */
  async update(id: string, changes: Partial<PickupLocationInput>): Promise<PickupLocation> {
    const { data } = await this.http.patch<PickupLocation>(`/pickup_locations/${encodeURIComponent(id)}`, changes);
    return data;
  }

  /** Makes it the default (and the Delivery Links' pickup). */
  async makeDefault(id: string): Promise<PickupLocation> {
    const { data } = await this.http.post<PickupLocation>(`/pickup_locations/${encodeURIComponent(id)}/default`);
    return data;
  }

  /** Archives it; the default can't be archived. */
  async archive(id: string): Promise<PickupLocation> {
    const { data } = await this.http.post<PickupLocation>(`/pickup_locations/${encodeURIComponent(id)}/archive`);
    return data;
  }

  async restore(id: string): Promise<PickupLocation> {
    const { data } = await this.http.post<PickupLocation>(`/pickup_locations/${encodeURIComponent(id)}/restore`);
    return data;
  }
}

/**
 * `dock.subMerchants` — platforms only: your own merchants, to book
 * deliveries for (pass `sub_merchant_id` to deliveries.create).
 */
export class SubMerchantsResource {
  /** @internal */
  constructor(private readonly http: AxiosInstance) {}

  async create(input: SubMerchantInput): Promise<SubMerchant> {
    const { data } = await this.http.post<SubMerchant>('/sub_merchants', input);
    return data;
  }

  async list(params: { reference?: string; limit?: number; offset?: number } = {}): Promise<ListResponse<SubMerchant>> {
    const { data } = await this.http.get<ListResponse<SubMerchant>>('/sub_merchants', { params });
    return data;
  }

  async retrieve(id: string): Promise<SubMerchant> {
    const { data } = await this.http.get<SubMerchant>(`/sub_merchants/${encodeURIComponent(id)}`);
    return data;
  }

  /** Change its details, or suspend it (`status: 'suspended'`): a suspended merchant can't be booked for. */
  async update(id: string, changes: Partial<SubMerchantInput> & { status?: 'active' | 'suspended' }): Promise<SubMerchant> {
    const { data } = await this.http.patch<SubMerchant>(`/sub_merchants/${encodeURIComponent(id)}`, changes);
    return data;
  }
}

/**
 * `dock.addressSessions` — a customer's address step on Dock's page, for your
 * own checkout: start one, send the customer to its `url`, read it, book with
 * `destination: { address_session: id }`.
 */
export class AddressSessionsResource {
  /** @internal */
  constructor(private readonly http: AxiosInstance) {}

  /** POST /v1/address_sessions — open for an hour. */
  async create(params: CreateAddressSessionRequest = {}, options: RequestOptions = {}): Promise<AddressSession> {
    const { data } = await this.http.post<AddressSession>('/address_sessions', params, { headers: idempotencyHeaders(options) });
    return data;
  }

  /** GET /v1/address_sessions/{id} — your own, in the key's mode. */
  async retrieve(id: string): Promise<AddressSession> {
    const { data } = await this.http.get<AddressSession>(`/address_sessions/${encodeURIComponent(id)}`);
    return data;
  }
}

/**
 * `dock.addressRequests` — ask a customer for their address by phone number:
 * Dock texts them your Delivery Link (at most once a day per number from
 * you, 100 numbers a day, 3 texts a day to a number from all businesses).
 */
export class AddressRequestsResource {
  /** @internal */
  constructor(private readonly http: AxiosInstance) {}

  /** POST /v1/address_requests — `texted` is 201; `already_asked` and `sandbox` are 200. */
  async create(params: CreateAddressRequestRequest, options: RequestOptions = {}): Promise<AddressRequest> {
    const { data } = await this.http.post<AddressRequest>('/address_requests', params, { headers: idempotencyHeaders(options) });
    return data;
  }
}

/** `dock.dockAddresses` — customers' saved places they've sent you. */
export class DockAddressesResource {
  /** @internal */
  constructor(private readonly http: AxiosInstance) {}

  /** GET /v1/dock_addresses/{code} — 404 unless the customer sent it to you (and hasn't forgotten it). */
  async retrieve(code: string): Promise<DockAddress> {
    const { data } = await this.http.get<DockAddress>(`/dock_addresses/${encodeURIComponent(code)}`);
    return data;
  }
}

/** `dock.metrics` — needs the account:read scope. */
export class MetricsResource {
  /** @internal */
  constructor(private readonly http: AxiosInstance) {}

  /**
   * GET /v1/metrics — completion metrics for your deliveries created in the
   * period. Throws 400 `invalid_request` on a malformed, reversed or over-long period.
   */
  async get(params: MetricsParams = {}): Promise<DeliveryMetrics> {
    const { data } = await this.http.get<DeliveryMetrics>('/metrics', { params });
    return data;
  }
}

/** `dock.account` */
export class AccountResource {
  /** @internal */
  constructor(private readonly http: AxiosInstance) {}

  /** GET /v1/account */
  async get(): Promise<Business> {
    const { data } = await this.http.get<Business>('/account');
    return data;
  }

  /** GET /v1/account/usage */
  async usage(): Promise<Usage> {
    const { data } = await this.http.get<Usage>('/account/usage');
    return data;
  }
}

/** `dock.keys` — needs the webhooks:manage scope. */
export class KeysResource {
  /** @internal */
  constructor(private readonly http: AxiosInstance) {}

  /** POST /v1/account/keys — the response carries the full key, once. */
  async create(params: CreateApiKeyRequest): Promise<CreatedApiKey> {
    const { data } = await this.http.post<CreatedApiKey>('/account/keys', params);
    return data;
  }

  /** GET /v1/account/keys: the keys of the calling key's environment. */
  async list(): Promise<ListResponse<ApiKey>> {
    const { data } = await this.http.get<ListResponse<ApiKey>>('/account/keys');
    return data;
  }

  /** DELETE /v1/account/keys/{id} — revokes the key. */
  async revoke(id: string): Promise<{ id: string; object: 'api_key'; revoked: true }> {
    const { data } = await this.http.delete<{ id: string; object: 'api_key'; revoked: true }>(`/account/keys/${path(id)}`);
    return data;
  }
}

/** `dock.webhooks` — endpoint management; needs the webhooks:manage scope. */
export class WebhooksResource {
  /** @internal */
  constructor(private readonly http: AxiosInstance) {}

  /** POST /v1/account/webhooks — the response carries the signing secret, once. */
  async create(params: CreateWebhookRequest): Promise<CreatedWebhookEndpoint> {
    const { data } = await this.http.post<CreatedWebhookEndpoint>('/account/webhooks', params);
    return data;
  }

  /** GET /v1/account/webhooks */
  async list(): Promise<ListResponse<WebhookEndpoint>> {
    const { data } = await this.http.get<ListResponse<WebhookEndpoint>>('/account/webhooks');
    return data;
  }

  /** PUT /v1/account/webhooks/{id} — only the fields you pass change. */
  async update(id: string, params: UpdateWebhookRequest): Promise<WebhookEndpoint> {
    const { data } = await this.http.put<WebhookEndpoint>(`/account/webhooks/${path(id)}`, params);
    return data;
  }

  /** DELETE /v1/account/webhooks/{id} */
  async delete(id: string): Promise<{ id: string; object: 'webhook_endpoint'; deleted: true }> {
    const { data } = await this.http.delete<{ id: string; object: 'webhook_endpoint'; deleted: true }>(
      `/account/webhooks/${path(id)}`,
    );
    return data;
  }

  /** POST /v1/account/webhooks/{id}/test — queues a signed sample delivery.completed event. */
  async test(id: string): Promise<{ object: 'webhook_test'; type: WebhookEvent; message: string }> {
    const { data } = await this.http.post<{ object: 'webhook_test'; type: WebhookEvent; message: string }>(
      `/account/webhooks/${path(id)}/test`,
    );
    return data;
  }

  /** GET /v1/account/webhooks/{id}/deliveries — the endpoint's delivery log, newest first. */
  async deliveries(id: string, params: ListWebhookDeliveriesParams = {}): Promise<ListResponse<WebhookDelivery>> {
    const { data } = await this.http.get<ListResponse<WebhookDelivery>>(
      `/account/webhooks/${path(id)}/deliveries`,
      { params },
    );
    return data;
  }

  /** GET /v1/webhook-events — every event that can fire, with a description and example payload. */
  async events(): Promise<WebhookEventCatalogue> {
    const { data } = await this.http.get<WebhookEventCatalogue>('/webhook-events');
    return data;
  }
}

/** `dock.invoices` */
export class InvoicesResource {
  /** @internal */
  constructor(private readonly http: AxiosInstance) {}

  /** GET /v1/account/invoices — newest period first. */
  async list(): Promise<ListResponse<Invoice>> {
    const { data } = await this.http.get<ListResponse<Invoice>>('/account/invoices');
    return data;
  }

  /** GET /v1/account/invoices/{id} — with line items. */
  async get(id: string): Promise<InvoiceWithItems> {
    const { data } = await this.http.get<InvoiceWithItems>(`/account/invoices/${path(id)}`);
    return data;
  }

  /** GET /v1/account/invoices/{id}/pdf — the invoice PDF bytes. */
  async pdf(id: string): Promise<Buffer> {
    return getBytes(this.http, `/account/invoices/${path(id)}/pdf`);
  }
}

/** `dock.wallet` */
export class WalletResource {
  /** @internal */
  constructor(private readonly http: AxiosInstance) {}

  /** GET /v1/wallet — balance plus the 10 latest transactions. */
  async get(): Promise<Wallet> {
    const { data } = await this.http.get<Wallet>('/wallet');
    return data;
  }

  /** GET /v1/wallet/balance */
  async balance(): Promise<WalletBalance> {
    const { data } = await this.http.get<WalletBalance>('/wallet/balance');
    return data;
  }

  /** GET /v1/wallet/transactions */
  async transactions(params: ListWalletTransactionsParams = {}): Promise<ListResponse<WalletTransaction>> {
    const { data } = await this.http.get<ListResponse<WalletTransaction>>('/wallet/transactions', { params });
    return data;
  }

  /** POST /v1/wallet/topup — Paystack; amount in naira. Send the payer to `authorization_url`. */
  async topUp(amount: number): Promise<WalletTopUp> {
    const { data } = await this.http.post<WalletTopUp>('/wallet/topup', { amount });
    return data;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Client
// ─────────────────────────────────────────────────────────────────────────────

/** Live and sandbox share one host: the API key decides the environment. */
const BASE_URL = 'https://api.bayanddock.com/v1';
/** dp_sandbox_ keys were issued before the Dock rename and still work. */
const SANDBOX_KEY_PREFIXES = ['dk_sandbox_', 'dp_sandbox_'];

export interface DockClientOptions {
  /** Override the API base URL (e.g. http://localhost:4000/v1). */
  baseUrl?: string;
  /**
   * Require a sandbox key: the constructor throws unless the key starts with
   * `dk_sandbox_`. The key alone decides the environment, so this only stops a
   * live key being used by mistake.
   */
  sandbox?: boolean;
  /** Request timeout in milliseconds. Defaults to 30 000. */
  timeoutMs?: number;
}

/**
 * Official TypeScript client for the Dock API.
 *
 * Every method throws {@link DockApiError} on a non-2xx response.
 */
export class DockClient {
  private readonly http: AxiosInstance;

  public readonly quotes: QuotesResource;
  public readonly deliveries: DeliveriesResource;
  /** Multi-stop runs: up to 5 drop-offs from one pickup with one rider. */
  public readonly runs: RunsResource;
  /** Pod lookups for choosing a fallback drop point. */
  public readonly pods: PodsResource;
  /** Platforms only: your own merchants. */
  public readonly subMerchants: SubMerchantsResource;
  public readonly pickupLocations: PickupLocationsResource;
  public readonly addressSessions: AddressSessionsResource;
  /** Ask a customer for their address by phone number. */
  public readonly addressRequests: AddressRequestsResource;
  public readonly dockAddresses: DockAddressesResource;
  /** Completion metrics for your deliveries. */
  public readonly metrics: MetricsResource;
  public readonly account: AccountResource;
  public readonly keys: KeysResource;
  public readonly webhooks: WebhooksResource;
  public readonly invoices: InvoicesResource;
  public readonly wallet: WalletResource;

  constructor(apiKey: string, options: DockClientOptions = {}) {
    if (!apiKey) throw new Error('Dock API key must not be empty.');

    if (options.sandbox && !SANDBOX_KEY_PREFIXES.some((prefix) => apiKey.startsWith(prefix))) {
      throw new Error('sandbox: true needs an API key starting with "dk_sandbox_".');
    }

    this.http = axios.create({
      baseURL: options.baseUrl ?? BASE_URL,
      timeout: options.timeoutMs ?? 30_000,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'X-Dock-SDK': `node/${SDK_VERSION}`,
      },
    });

    this.http.interceptors.response.use(
      (res) => res,
      (err: AxiosError) => {
        throw DockApiError.fromAxios(err);
      },
    );

    this.quotes = new QuotesResource(this.http);
    this.deliveries = new DeliveriesResource(this.http);
    this.runs = new RunsResource(this.http);
    this.pods = new PodsResource(this.http);
    this.subMerchants = new SubMerchantsResource(this.http);
    this.pickupLocations = new PickupLocationsResource(this.http);
    this.addressSessions = new AddressSessionsResource(this.http);
    this.addressRequests = new AddressRequestsResource(this.http);
    this.dockAddresses = new DockAddressesResource(this.http);
    this.metrics = new MetricsResource(this.http);
    this.account = new AccountResource(this.http);
    this.keys = new KeysResource(this.http);
    this.webhooks = new WebhooksResource(this.http);
    this.invoices = new InvoicesResource(this.http);
    this.wallet = new WalletResource(this.http);
  }

  /** GET /v1/pricing — plans, express terms and package sizes. Prices come from quotes.create. */
  async getPricing(): Promise<PricingMatrix> {
    const { data } = await this.http.get<PricingMatrix>('/pricing');
    return data;
  }

  /**
   * GET /v1/service_areas — the states Dock delivers in, all of each. A
   * trip inside one state is served at any distance; between two states, up
   * to 150 km by road. Anything else is refused with 400 outside_service_area.
   */
  async getServiceAreas(): Promise<ListResponse<ServiceArea>> {
    const { data } = await this.http.get<ListResponse<ServiceArea>>('/service_areas');
    return data;
  }

  /** GET /v1/slots — pickup windows over the next few days (Africa/Lagos). */
  async getPickupSlots(): Promise<PickupSlotList> {
    const { data } = await this.http.get<PickupSlotList>('/slots');
    return data;
  }

  /** POST /v1/address/validate — where an address is on the map. */
  async validateAddress(params: ValidateAddressRequest): Promise<AddressValidation> {
    const { data } = await this.http.post<AddressValidation>('/address/validate', params);
    return data;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Webhook verification
// ─────────────────────────────────────────────────────────────────────────────

/** Default window for rejecting replayed webhooks, in seconds. */
export const DEFAULT_WEBHOOK_TOLERANCE_SEC = 300;

/**
 * Verify an inbound webhook. Dock sends
 * `X-Dock-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256>`, the HMAC taken
 * with your endpoint's signing secret over `"<t>.<raw body>"`. The comparison
 * is constant-time.
 *
 * @param rawBody         The raw request body, exactly as received (not re-serialized JSON).
 * @param signatureHeader The `X-Dock-Signature` header value.
 * @param secret          The endpoint's `whsec_…` signing secret.
 * @param toleranceSec    Reject timestamps further than this from now (default 300). Pass 0 to skip.
 */
export function verifyWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  secret: string,
  toleranceSec: number = DEFAULT_WEBHOOK_TOLERANCE_SEC,
): boolean {
  const parsed = parseSignatureHeader(signatureHeader);
  if (!parsed) return false;

  if (toleranceSec > 0 && Math.abs(Date.now() / 1000 - parsed.timestamp) > toleranceSec) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${parsed.timestamp}.`)
    .update(rawBody)
    .digest();
  return parsed.signatures.some((signature) => {
    const given = Buffer.from(signature, 'hex');
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  });
}

/**
 * Verify an inbound webhook and return its envelope
 * `{ id, type, api_version, created_at, data: { object } }`.
 * Throws {@link DockWebhookError} when the signature is missing, wrong or
 * stale, or the body is not a Dock event.
 */
export function parseWebhookEvent(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  secret: string,
  toleranceSec: number = DEFAULT_WEBHOOK_TOLERANCE_SEC,
): WebhookPayload {
  if (!verifyWebhookSignature(rawBody, signatureHeader, secret, toleranceSec)) {
    throw new DockWebhookError('invalid_signature', 'Webhook signature is missing, invalid or outside the tolerance window.');
  }

  let event: unknown;
  try {
    event = JSON.parse(rawBody.toString());
  } catch {
    throw new DockWebhookError('invalid_payload', 'Webhook body is not valid JSON.');
  }
  if (!isWebhookPayload(event)) {
    throw new DockWebhookError('invalid_payload', 'Webhook body is not a Dock event envelope.');
  }
  return event;
}

/** What event types begin with: a delivery's, a Delivery Link's, an address session's. */
const EVENT_FAMILIES = ['delivery.', 'delivery_link.', 'address_session.'];

function isWebhookPayload(value: unknown): value is WebhookPayload {
  if (typeof value !== 'object' || value === null) return false;
  const e = value as Record<string, unknown>;
  const data = e.data as Record<string, unknown> | null | undefined;
  return typeof e.id === 'string'
    && typeof e.type === 'string' && EVENT_FAMILIES.some((f) => (e.type as string).startsWith(f))
    && typeof e.api_version === 'string'
    && typeof e.created_at === 'string'
    && typeof data === 'object' && data !== null
    && typeof data.object === 'object' && data.object !== null;
}

/** Every `v1` value is kept so a header carrying several signatures still verifies. */
function parseSignatureHeader(header: string | undefined): { timestamp: number; signatures: string[] } | null {
  if (!header) return null;
  let timestamp: number | undefined;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [key, value] = part.trim().split('=', 2);
    if (key === 't') timestamp = Number(value);
    else if (key === 'v1' && value && /^[0-9a-f]+$/i.test(value)) signatures.push(value);
  }
  if (timestamp === undefined || !Number.isFinite(timestamp) || signatures.length === 0) return null;
  return { timestamp, signatures };
}

// ─────────────────────────────────────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Thrown on any non-2xx response, or with status 0 when the request never
 * reached the API.
 *
 * The API answers every error as
 * `{ "error": { "code": "...", "message": "...", "request_id": "...", ...details } }`.
 * `message` is for people; `code` is stable to branch on; quote `request_id`
 * to support.
 */
export class DockApiError extends Error {
  /** HTTP status; 0 when the request never reached the API. */
  public readonly status: number;
  /**
   * e.g. `invalid_request`, `unauthorized`, `forbidden`, `not_found`,
   * `conflict`, `unprocessable`, `rate_limited`, `cannot_cancel`,
   * `not_reschedulable`, `invalid_slot`, `insufficient_funds`,
   * `destination_locked`, `internal_error`. Undefined only when the request
   * never reached the API.
   */
  public readonly code: string | undefined;
  /** From `error.request_id`, else the X-Request-Id response header. */
  public readonly request_id: string | undefined;
  /** Any other fields inside `error`, e.g. `available_slots` on `invalid_slot`. */
  public readonly details: Record<string, unknown>;
  /** On `rate_limited` (429): seconds to wait before retrying, from Retry-After. */
  public readonly retry_after: number | undefined;
  /** The parsed response body, when there was one. */
  public readonly body: unknown;

  constructor(
    message: string,
    fields: {
      status: number;
      code?: string;
      request_id?: string;
      details?: Record<string, unknown>;
      retry_after?: number;
      body?: unknown;
    },
  ) {
    super(message);
    this.name = 'DockApiError';
    this.status = fields.status;
    this.code = fields.code;
    this.request_id = fields.request_id;
    this.details = fields.details ?? {};
    this.retry_after = fields.retry_after;
    this.body = fields.body;
  }

  /** @internal */
  static fromAxios(err: AxiosError): DockApiError {
    const response = err.response;
    let body: unknown = response?.data;

    // Binary endpoints (label, invoice PDF) hand back error bodies as bytes
    if (body instanceof ArrayBuffer || Buffer.isBuffer(body)) {
      try { body = JSON.parse(Buffer.from(body as ArrayBuffer).toString('utf8')); } catch { /* not JSON */ }
    }

    const error = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined;
    const { code, message, request_id: requestId, ...details } =
      error && typeof error === 'object' ? error as Record<string, unknown> : {} as Record<string, unknown>;
    const headerId = response?.headers?.['x-request-id'];
    const retryAfter = Number(response?.headers?.['retry-after']);

    return new DockApiError(
      typeof message === 'string' ? message : err.message || 'Unknown API error',
      {
        status:      response?.status ?? 0,
        code:        typeof code === 'string' ? code : undefined,
        request_id:  typeof requestId === 'string' ? requestId : typeof headerId === 'string' ? headerId : undefined,
        details,
        retry_after: retryAfter > 0 ? retryAfter : undefined,
        body,
      },
    );
  }
}

/** Thrown by {@link parseWebhookEvent}. */
export class DockWebhookError extends Error {
  constructor(public readonly code: 'invalid_signature' | 'invalid_payload', message: string) {
    super(message);
    this.name = 'DockWebhookError';
  }
}

export default DockClient;
