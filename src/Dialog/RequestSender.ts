import { Method } from '../Constants';
import type { Dialog, DialogRequestOptions } from '../Dialog';
import { EnhancedEventEmitter } from '../enhancedEvents';
import { Logger } from '../Logger';
import { RequestSender } from '../RequestSender';
import type { IncomingResponse, OutgoingRequest } from '../SIPMessage';
import { Status as TransactionStatus } from '../Transactions';
import type { UACore } from '../UACore';

const logger = new Logger('DialogRequestSender');

/**
 * What the 491 handling reads from the dialog owner when it is an RTCSession
 * (C5 extension).
 */
export type SessionLike = {
	readonly direction?: string | null;
	readonly connection?: { readonly signalingState?: string } | null;
};

/**
 * What a child asks its owner for when it has a request to send. The sender
 * comes back through the callback, which is undefined when there is no
 * dialog to send the request within.
 *
 * @internal
 */
export type GetRequestSender = [
	method: Method,
	options: DialogRequestOptions,
	callback: (requestSender: DialogRequestSender) => void,
];

/**
 * What a dialog request sender reports to the applicant.
 */
export type DialogRequestSenderEvents = {
	// Private events.
	'@requesttimeout': [];
	'@transporterror': [];
	'@successresponse': [response: IncomingResponse];
	'@errorresponse': [response: IncomingResponse];
	'@authenticated': [request: OutgoingRequest];
	'@dialogerror': [response: IncomingResponse];
};

export class DialogRequestSender extends EnhancedEventEmitter<DialogRequestSenderEvents> {
	#dialog: Dialog;
	#ua: UACore;
	#request: OutgoingRequest;
	/**
	 * RFC3261 14.1 Modifying an Existing Session. UAC Behavior.
	 */
	#reattempt = false;
	/**
	 * The session the request belongs to, set by `RTCSession`, for the 491
	 * handling (C5 extension).
	 *
	 * @internal
	 */
	session?: SessionLike;

	constructor(dialog: Dialog, request: OutgoingRequest) {
		super();

		this.#dialog = dialog;
		this.#ua = dialog.ua;
		this.#request = request;
	}

	get request(): OutgoingRequest {
		return this.#request;
	}

	send(): void {
		const requestSender = new RequestSender(this.#ua, this.#request);

		requestSender.on('@requesttimeout', () => {
			this.emit('@requesttimeout');
		});

		requestSender.on('@transporterror', () => {
			this.emit('@transporterror');
		});

		requestSender.on('@authenticated', request => {
			this.emit('@authenticated', request);
		});

		requestSender.on('@receiveresponse', response => {
			this.#receiveResponse(response);
		});

		requestSender.send();

		const clientTransaction = requestSender.clientTransaction;

		// RFC3261 14.2 Modifying an Existing Session -UAC BEHAVIOR-.
		//
		// NOTE: `send()` always creates the client transaction, and the `'state'
		// in` check just narrows out `AckClientTransaction` (the only one with no
		// state), which the method check already makes impossible here.
		if (
			(this.#request.method === Method.INVITE ||
				(this.#request.method === Method.UPDATE && this.#request.body)) &&
			clientTransaction &&
			'state' in clientTransaction &&
			clientTransaction.state !== TransactionStatus.TERMINATED
		) {
			this.#dialog.uac_pending_reply = true;

			const stateChanged = (): void => {
				if (
					clientTransaction.state === TransactionStatus.ACCEPTED ||
					clientTransaction.state === TransactionStatus.COMPLETED ||
					clientTransaction.state === TransactionStatus.TERMINATED
				) {
					clientTransaction.removeListener('@statechanged', stateChanged);
					this.#dialog.uac_pending_reply = false;
				}
			};

			clientTransaction.on('@statechanged', stateChanged);
		}
	}

	#receiveResponse(response: IncomingResponse): void {
		// RFC3261 12.2.1.2 408 or 481 is received for a request within a dialog.
		if (response.status_code === 408 || response.status_code === 481) {
			this.emit('@dialogerror', response);
		} else if (
			response.method === Method.INVITE &&
			response.status_code === 491
		) {
			if (this.#reattempt) {
				logger.warn('receiveResponse: received 491 once again');
				this.emit('@errorresponse', response);
			} else {
				const sess = this.session;
				// RFC 3261 14.1, UAC receives 491: if it owns the Call-ID (it sent
				// the initial INVITE) wait 2.1 to 4 s, otherwise 0 to 2 s.
				let tmo = sess?.direction === 'outgoing' ? 2100 : 100;

				tmo = Math.floor(tmo + 1900 * Math.random());
				logger.debug(
					`receiveResponse: received 491: ${JSON.stringify({
						cseq: response?.cseq,
						sess_direction: sess?.direction,
						tmo,
						signalingState: sess?.connection?.signalingState,
					})}`
				);

				setTimeout(() => {
					if (!this.#dialog.isTerminated()) {
						if (
							this.#request.body &&
							this.#request.body.indexOf('\no=') > 0 &&
							sess?.connection?.signalingState !== 'have-local-offer'
						) {
							logger.warn(
								`another sdp exchange occurred after 491: ${JSON.stringify({
									cseq: response?.cseq,
									signalingState: sess?.connection?.signalingState,
								})}`
							);

							return;
						}

						this.#reattempt = true;

						// NOTE: The dialog always has a local sequence number here, since
						// `Dialog.sendRequest()` created the request being retried.
						const localSeqnum = (this.#dialog.local_seqnum ?? 0) + 1;

						this.#dialog.local_seqnum = localSeqnum;
						this.#request.cseq = localSeqnum;
						this.#request.setHeader(
							'cseq',
							`${localSeqnum} ${this.#request.method}`
						);
						logger.debug(
							`second attempt on 491: ${JSON.stringify({
								cseq: response?.cseq,
								request_cseq: this.#request.cseq,
								local_seqnum: this.#dialog.local_seqnum,
								signalingState: sess?.connection?.signalingState,
							})}`
						);
						this.send();
					}
				}, tmo);
			}
		} else if (response.status_code >= 200 && response.status_code < 300) {
			this.emit('@successresponse', response);
		} else if (response.status_code >= 300) {
			this.emit('@errorresponse', response);
		}
	}
}
