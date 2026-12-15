/*
 * Subscription: the client side of a SIP subscription, RFC 3265 / RFC 6665
 * (C5 extension, created by `UA.subscribeC5()`).
 *
 * Unlike the Subscriber of JsSIP it keeps the subscription alive itself:
 * with the option `refresh` it re-SUBSCRIBEs before the subscription expires.
 */

import { EventEmitter } from 'events';

import * as JsSIP_C from './Constants';
import type { Originator } from './Constants';
import { Logger } from './Logger';
import { RequestSender } from './RequestSender';
import * as SIPMessage from './SIPMessage';
import type { IncomingRequest, IncomingResponse } from './SIPMessage';
import type { Transport } from './Transport';
import type { UA } from './UA';
import type { URI } from './URI';
import * as Utils from './Utils';

const logger = new Logger('Subscription');

const MIN_SUBSCRIBE_EXPIRES = 10; // In seconds.

/**
 * Reported when a 2xx response to the initial SUBSCRIBE arrived.
 */
export type SubscriptionAcceptedEvent = {
	originator: Originator;
	response: IncomingResponse;
};

/**
 * Reported for a NOTIFY received, as 'confirmed' for the first one after the
 * subscription was accepted and as 'notify' for each of them.
 */
export type SubscriptionNotifyEvent = {
	originator: Originator;
	request: IncomingRequest;
	info: { contentType: string | undefined; body: string | undefined };
};

/**
 * Reported when the subscription is about to expire, if listened to. The
 * listener has to call `subscribe()` itself to refresh it.
 */
export type SubscriptionExpiringEvent = {
	originator: Originator;
};

/**
 * Reported when the subscription is over.
 */
export type SubscriptionEndEvent = {
	originator: Originator;
	message: IncomingRequest | IncomingResponse | null;
	cause: JsSIP_C.causes | string | undefined;
};

/**
 * The events a {@link Subscription} emits.
 */
export type SubscriptionEventMap = {
	accepted: [event: SubscriptionAcceptedEvent];
	confirmed: [event: SubscriptionNotifyEvent];
	notify: [event: SubscriptionNotifyEvent];
	subscriptionExpiring: [event: SubscriptionExpiringEvent];
	ended: [event: SubscriptionEndEvent];
};

/**
 * Listeners of the events, by event name.
 */
export type SubscriptionEventHandlers = {
	[K in keyof SubscriptionEventMap]: (...args: SubscriptionEventMap[K]) => void;
};

/**
 * Options accepted by `subscribe()`.
 */
export type SubscribeOptions = {
	/**
	 * Whole `Name: value` header field lines to add to the SUBSCRIBE.
	 */
	extraHeaders?: string[] | null;
	/**
	 * Requested duration of the subscription, in seconds. Taken when at
	 * least 90, otherwise the `register_expires` configuration parameter
	 * applies.
	 */
	expires?: number;
	/**
	 * Whether to re-SUBSCRIBE before the subscription expires, when nothing
	 * listens to 'subscriptionExpiring'.
	 */
	refresh?: boolean;
	/**
	 * Listeners registered before the SUBSCRIBE is sent.
	 */
	eventHandlers?: Partial<SubscriptionEventHandlers>;
};

export class Subscription extends EventEmitter<SubscriptionEventMap> {
	#ua: UA;
	#transport: Transport;
	#event: string;
	#subsuri: URI;
	#expires: number;
	#refresh = false;

	// Call-ID and CSeq values RFC3261 10.2.
	#call_id: string;
	#from_tag: string;
	#to_tag: string | undefined = undefined;
	#id: string;
	#cseq = 0;

	#to_uri: URI;

	#subscriptionRefresh = 0;
	#subscriptionTimer: ReturnType<typeof setTimeout> | null = null;

	// Ongoing SUBSCRIBE request.
	#subscribing = false;

	#state = 'TRYING';
	#active = false;
	#accepted = false;

	// Contact header.
	#contact: string;

	// Custom headers for SUBSCRIBE and un-SUBSCRIBE.
	#extraHeaders: string[] = [];

	/**
	 * @throws
	 * - `TypeError` if the target is not a valid one.
	 */
	constructor(
		ua: UA,
		target: string | URI,
		event: string,
		transport: Transport
	) {
		super();

		const subsuri = ua.normalizeTarget(target);

		if (!subsuri) {
			throw new TypeError(`Invalid target: ${String(target)}`);
		}

		this.#ua = ua;
		this.#transport = transport;

		this.#event = event;
		this.#subsuri = subsuri;
		this.#expires = ua.configuration.register_expires;

		this.#call_id = Utils.createRandomToken(22);
		this.#from_tag = Utils.newTag();
		this.#id = this.#call_id + this.#from_tag;

		this.#to_uri = this.#subsuri;

		this.#contact = this.#ua.contact.toString();

		logger.debug('Subscription initialized');
	}

	get id(): string {
		return this.#id;
	}

	get state(): string {
		return this.#state;
	}

	get active(): boolean {
		return this.#accepted && this.#active;
	}

	get transport(): Transport {
		return this.#transport;
	}

	isEnded(): boolean {
		return !this.#subscribing && !this.#accepted;
	}

	setExtraHeaders(extraHeaders: string[] | null | undefined): void {
		this.#extraHeaders = Array.isArray(extraHeaders)
			? extraHeaders.slice()
			: [];
	}

	subscribe(options?: SubscribeOptions | null): void {
		logger.debug('subscribe...');
		if (options?.expires && options.expires >= 90) {
			this.#expires = options.expires;
		}
		if (options?.refresh) {
			this.#refresh = options.refresh;
		}
		if (options?.extraHeaders) {
			this.setExtraHeaders(options.extraHeaders);
		}

		if (this.#subscribing) {
			logger.debug('SUBSCRIBE request in progress...');

			return;
		}

		const extraHeaders = this.#extraHeaders.slice();

		extraHeaders.push(`Event: ${this.#event}`);
		extraHeaders.push(`Contact: ${this.#contact}`);
		extraHeaders.push(`Expires: ${this.#expires}`);

		if (options?.eventHandlers) {
			const handlers = options.eventHandlers;

			for (const event of Object.keys(
				handlers
			) as (keyof SubscriptionEventMap)[]) {
				const handler = handlers[event];

				if (handler) {
					this.on(event, handler as (...args: unknown[]) => void);
				}
			}
		}

		logger.debug(
			'creating SUBSCRIBE request...',
			this.#subsuri,
			this.#to_uri,
			this.#from_tag,
			this.#call_id,
			this.#cseq + 1
		);

		const request = new SIPMessage.OutgoingRequest(
			JsSIP_C.SUBSCRIBE,
			this.#subsuri,
			this.#ua,
			{
				to_uri: this.#to_uri,
				to_tag: this.#to_tag,
				from_tag: this.#from_tag,
				call_id: this.#call_id,
				cseq: (this.#cseq += 1),
			},
			extraHeaders
		);

		logger.debug('creating request sender...');
		const request_sender = new RequestSender(this.#ua, request, {
			onRequestTimeout: () => {
				this.#subscriptionFailure(null, JsSIP_C.causes.REQUEST_TIMEOUT);
			},
			onTransportError: () => {
				this.#subscriptionFailure(null, JsSIP_C.causes.CONNECTION_ERROR);
			},
			// Increase the CSeq on authentication.
			onAuthenticated: () => {
				this.#cseq += 1;
			},
			onReceiveResponse: response => {
				// Discard responses to older SUBSCRIBE/un-SUBSCRIBE requests.
				if (response.cseq !== this.#cseq) {
					return;
				}

				// Clear subscription timer.
				if (this.#subscriptionTimer !== null) {
					clearTimeout(this.#subscriptionTimer);
					this.#subscriptionTimer = null;
				}

				switch (true) {
					case /^1[0-9]{2}$/.test(String(response.status_code)): {
						// Ignore provisional responses.
						break;
					}

					case /^2[0-9]{2}$/.test(String(response.status_code)): {
						this.#subscribing = false;
						this.#to_tag = response.to_tag ?? undefined;

						let expires: string | number | undefined =
							response.getHeader('expires');

						if (!expires) {
							expires = this.#expires;
						}

						this.scheduleRefreshTimer(Number(expires));

						if (!this.#accepted) {
							const data: SubscriptionAcceptedEvent = {
								originator: 'remote',
								response,
							};

							this.#state = 'ACCEPTED';
							this.#accepted = true;
							this.#ua.newSubscription(this);
							this.emit('accepted', data);
						}

						break;
					}

					default: {
						const cause = Utils.sipErrorCause(response.status_code);

						this.#subscriptionFailure(response, cause);
					}
				}
			},
		});

		logger.debug('sending request...');
		this.#subscribing = true;
		request_sender.send();
		logger.debug('SUBSCRIBE request sent.');
	}

	scheduleRefreshTimer(seconds: number): void {
		if (this.#subscriptionTimer !== null) {
			clearTimeout(this.#subscriptionTimer);
			this.#subscriptionTimer = null;
		}

		if (seconds < MIN_SUBSCRIBE_EXPIRES) {
			seconds = MIN_SUBSCRIBE_EXPIRES;
		}

		const timeout =
			seconds > 64
				? (seconds * 1000) / 2 +
					Math.floor((seconds / 2 - 32) * 1000 * Math.random())
				: seconds * 1000 - 5000;

		const refreshTime = Date.now() + timeout;
		const refreshDate = new Date(refreshTime);

		// Re-Subscribe or emit an event before the expiration interval has elapsed.
		logger.debug(
			'resubscribing in ',
			timeout,
			'ms at ',
			refreshDate.toString()
		);
		this.#subscriptionRefresh = refreshTime;
		this.#subscriptionTimer = setTimeout(() => {
			this.#subscriptionTimer = null;
			logger.debug(
				'resubscription timer scheduled for ',
				refreshDate.toString(),
				' fired at ',
				Date()
			);
			// If there are no listeners for subscriptionExpiring, renew subscription.
			// If there are listeners, let the function listening do the subscribe call.
			if (this.listeners('subscriptionExpiring').length > 0) {
				this.emit('subscriptionExpiring', { originator: 'local' });
			} else if (this.#refresh) {
				this.subscribe(null);
			}
		}, timeout);
	}

	/**
	 * In dialog Request Reception
	 */
	receiveRequest(request: IncomingRequest): void {
		logger.debug('receiveRequest()');

		if (request.method !== JsSIP_C.NOTIFY) {
			request.reply(405, 'Method Not Allowed');

			return;
		}

		logger.debug('receiveRequest(): NOTIFY');

		const data: SubscriptionNotifyEvent = {
			originator: 'remote',
			request,
			info: {
				contentType: request.getHeader('Content-Type'),
				body: request.body,
			},
		};

		request.reply(200);
		if (this.#accepted && !this.#active) {
			this.#active = true;
			this.emit('confirmed', data);
		}

		const subsState = request.getHeader('Subscription-State');

		if (subsState) {
			const semi = subsState.indexOf(';');

			if (semi > 0) {
				this.#state = subsState.substring(0, semi).trim().toUpperCase();

				const epos = subsState.indexOf('expires=', semi);

				if (epos > semi && this.#state === 'ACTIVE') {
					const expires = parseInt(subsState.substring(epos + 8));
					const refresh = Date.now() + 1000 * expires - 3000;

					logger.debug(
						'calculated refresh at ',
						refresh,
						' subscriptionRefresh',
						this.#subscriptionRefresh
					);
					if (refresh < this.#subscriptionRefresh) {
						this.scheduleRefreshTimer(expires);
					}
				}
			} else {
				this.#state = subsState.trim().toUpperCase();
			}
		}

		logger.debug('emitting notify event');
		this.emit('notify', data);

		if (this.#state === 'TERMINATED') {
			if (this.#subscriptionTimer !== null) {
				clearTimeout(this.#subscriptionTimer);
				this.#subscriptionTimer = null;
			}
			this.#unsubscribed(request, 'Terminated');
		}

		if (this.#subscriptionRefresh && this.#subscriptionTimer) {
			const refreshDate = new Date(this.#subscriptionRefresh);

			logger.debug('subscriptionRefresh at ', refreshDate.toString());
		}
	}

	unsubscribe(options: object = {}): void {
		logger.debug(`unsubscribe ${JSON.stringify(options)}`);
		if (this.isEnded()) {
			logger.debug('already unsubscribed');

			return;
		}

		this.#state = 'TERMINATED';
		this.#active = false;
		this.#accepted = false;

		// Clear the subscription timer.
		if (this.#subscriptionTimer !== null) {
			clearTimeout(this.#subscriptionTimer);
			this.#subscriptionTimer = null;
		}

		const extraHeaders = this.#extraHeaders.slice();

		extraHeaders.push(`Event: ${this.#event}`);
		extraHeaders.push(`Contact: ${this.#contact}`);
		extraHeaders.push('Expires: 0');

		const request = new SIPMessage.OutgoingRequest(
			JsSIP_C.SUBSCRIBE,
			this.#subsuri,
			this.#ua,
			{
				to_uri: this.#to_uri,
				to_tag: this.#to_tag,
				from_tag: this.#from_tag,
				call_id: this.#call_id,
				cseq: (this.#cseq += 1),
			},
			extraHeaders
		);

		const request_sender = new RequestSender(this.#ua, request, {
			onRequestTimeout: () => {
				this.#unsubscribed(null, JsSIP_C.causes.REQUEST_TIMEOUT);
			},
			onTransportError: () => {
				this.#unsubscribed(null, JsSIP_C.causes.CONNECTION_ERROR);
			},
			// Increase the CSeq on authentication.
			onAuthenticated: () => {
				this.#cseq += 1;
			},
			onReceiveResponse: response => {
				switch (true) {
					case /^1[0-9]{2}$/.test(String(response.status_code)): {
						// Ignore provisional responses.
						break;
					}
					case /^2[0-9]{2}$/.test(String(response.status_code)): {
						this.#unsubscribed(response);
						break;
					}
					default: {
						const cause = Utils.sipErrorCause(response.status_code);

						this.#unsubscribed(response, cause);
					}
				}
			},
		});

		request_sender.send();
	}

	terminate(options: object = {}): void {
		logger.debug('terminate()');
		this.unsubscribe(options);
	}

	close(): void {
		if (this.#active) {
			this.unsubscribe();
		}
	}

	onTransportClosed(): void {
		this.#subscribing = false;
		if (this.#subscriptionTimer !== null) {
			clearTimeout(this.#subscriptionTimer);
			this.#subscriptionTimer = null;
		}

		if (this.#active) {
			this.#active = false;
			this.#unsubscribed(null, JsSIP_C.causes.CONNECTION_ERROR);
		}
	}

	#subscriptionFailure(
		response: IncomingResponse | null,
		cause: JsSIP_C.causes
	): void {
		this.#subscribing = false;

		if (this.#active) {
			this.#active = false;
			this.#unsubscribed(response, cause);
		}
	}

	#unsubscribed(
		message: IncomingRequest | IncomingResponse | null,
		cause?: JsSIP_C.causes | string
	): void {
		const data: SubscriptionEndEvent = {
			originator: message && cause ? 'remote' : 'local',
			message,
			cause,
		};

		logger.debug(
			`unsubscribed ${message ? String(message) : 'no response'} ${
				cause ?? 'unknown cause'
			}`
		);
		this.#state = 'TERMINATED';
		this.#subscribing = false;
		this.#active = false;
		this.emit('ended', data);
		this.#ua.destroySubscription(this);
	}
}
