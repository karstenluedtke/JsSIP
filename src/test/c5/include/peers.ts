// Remote parties for the tests of the C5 extensions: scripted sockets that
// play the other end of a call, built on the helpers of the upstream suites.

import { once } from 'events';
import { setTimeout as delay } from 'timers/promises';
import type { RTCSession } from '../../../RTCSession';
import { UA, type UAConfiguration } from '../../../UA';
import {
	body,
	buildRequest,
	buildResponse,
	cseq,
	header,
	method,
	status,
	tag,
} from '../../include/sipMessage';
import TestSocket from '../../include/TestSocket';
import { startUA, stopUA } from '../../include/ua';
import { sdp } from '../../include/webrtc';

export const LOCAL_URI = 'sip:alice@example.com';
export const LOCAL_CONTACT = 'sip:alice@abcdefabcdef.invalid;transport=ws';
export const PEER_URI = 'sip:bob@example.com';
export const PEER_CONTACT = 'sip:bob@192.0.2.1:5060';
export const PEER_TAG = 'peertag';

// The incoming call of a CallerPeer.
export const INCOMING_CALL_ID = 'the-incoming-call';

/**
 * How the peer answers a request: a status code, and optionally a body. A
 * `true` body is the peer's SDP, with Content-Type application/sdp.
 */
export type Reply = {
	code: number;
	body?: string | true;
	contentType?: string;
	extraHeaders?: string[];
	reason?: string;
};

/**
 * The SDP the peer answers with, or offers.
 */
export const PEER_SDP = sdp(1000);

/**
 * Lets the given time pass, for what the UA does asynchronously.
 */
export function settle(ms = 50): Promise<void> {
	return delay(ms);
}

/**
 * What both kinds of peer have in common: answering the requests the UA sends
 * within the dialog, acknowledging the answers to their own INVITEs, and
 * sending requests within the dialog.
 */
abstract class Peer extends TestSocket {
	/**
	 * Replies to the re-INVITEs the UA sends, one list per re-INVITE, in order.
	 * Once they are used up, a re-INVITE is answered 200 with SDP.
	 */
	reinviteReplies: Reply[][] = [];
	/**
	 * Replies to the requests the UA sends within the dialog, other than
	 * INVITE and ACK, by method. Unlisted methods are answered 200.
	 */
	inDialogReplies: Map<string, Reply> = new Map();
	protected cseqNumber = 0;

	/**
	 * Sends a request within the dialog.
	 */
	sendInDialog(
		name: string,
		extraHeaders: string[] = [],
		content: { contentType?: string; body?: string } = {}
	): void {
		this.receive(this.inDialog(name, extraHeaders, content));
	}

	/**
	 * Answers a request the UA sent earlier.
	 */
	respond(request: string, ...replies: Reply[]): void {
		this.receive(...replies.map(answer => this.reply(request, answer)));
	}

	/**
	 * Re-offers the call with a re-INVITE carrying the given SDP.
	 */
	reinvite(offer: string = PEER_SDP): void {
		this.sendInDialog('INVITE', [`Contact: <${PEER_CONTACT}>`], {
			contentType: 'application/sdp',
			body: offer,
		});
	}

	/**
	 * Builds a request within the dialog, as the peer sees it.
	 */
	protected abstract inDialog(
		name: string,
		extraHeaders: string[],
		content: { contentType?: string; body?: string }
	): string;

	protected reply(request: string, answer: Reply): string {
		const payload = answer.body === true ? PEER_SDP : answer.body;
		const contentType =
			answer.contentType ??
			(answer.body === true ? 'application/sdp' : undefined);

		return buildResponse(request, answer.code, {
			// A 100 Trying creates nothing, so it gets no tag of ours.
			toTag: answer.code > 100 ? PEER_TAG : undefined,
			reason: answer.reason,
			extraHeaders: [
				...(method(request) === 'INVITE' && answer.code > 100
					? [`Contact: <${PEER_CONTACT}>`]
					: []),
				...(answer.extraHeaders ?? []),
			],
			contentType: payload !== undefined ? contentType : undefined,
			body: payload,
		});
	}

	/**
	 * Answers the requests the UA sends within the dialog.
	 */
	protected answerInDialog(request: string): boolean {
		const name = method(request);

		if (name === 'ACK') {
			return true;
		}

		if (name === 'INVITE') {
			const replies = this.reinviteReplies.shift() ?? [
				{ code: 200, body: true },
			];

			this.receive(...replies.map(answer => this.reply(request, answer)));

			return true;
		}

		if (tag(header(request, 'To'))) {
			// An UPDATE that carries an offer is answered with SDP.
			const offer = name === 'UPDATE' && body(request).startsWith('v=');

			this.receive(
				this.reply(
					request,
					this.inDialogReplies.get(name) ?? {
						code: 200,
						body: offer || undefined,
					}
				)
			);

			return true;
		}

		return false;
	}

	protected override onResponse(response: string): void {
		// The answers to the INVITEs the peer sends need an ACK.
		if (
			method(response) === 'INVITE' &&
			status(response) >= 200 &&
			status(response) < 300
		) {
			this.receive(
				buildRequest('ACK', LOCAL_CONTACT, {
					from: header(response, 'From'),
					to: header(response, 'To'),
					callId: header(response, 'Call-ID'),
					cseq: cseq(response).number,
				})
			);
		}
	}
}

/**
 * The party the UA calls: it answers the initial INVITE with the given
 * replies, and every request within the dialog.
 */
export class CalleePeer extends Peer {
	/**
	 * Replies to the initial INVITEs, one list per INVITE, in order. Once they
	 * are used up, the replies given to the constructor apply.
	 */
	initialReplies: Reply[][] = [];

	constructor(
		private readonly inviteReplies: Reply[] = [
			{ code: 100 },
			{ code: 180 },
			{ code: 200, body: true },
		]
	) {
		super();
	}

	/**
	 * The initial INVITE the UA sent.
	 */
	get invite(): string {
		return this.requests('INVITE')[0]!;
	}

	protected override onRequest(request: string): void {
		const initial = method(request) === 'INVITE' && !tag(header(request, 'To'));

		if (initial) {
			const replies = this.initialReplies.shift() ?? this.inviteReplies;

			this.receive(...replies.map(answer => this.reply(request, answer)));
		} else if (method(request) === 'CANCEL') {
			const invite = this.requests('INVITE').find(
				sent =>
					header(sent, 'Call-ID') === header(request, 'Call-ID') &&
					!tag(header(sent, 'To'))
			)!;

			this.receive(
				this.reply(request, { code: 200 }),
				this.reply(invite, { code: 487 })
			);
		} else {
			this.answerInDialog(request);
		}
	}

	protected inDialog(
		name: string,
		extraHeaders: string[],
		content: { contentType?: string; body?: string }
	): string {
		return buildRequest(name, LOCAL_CONTACT, {
			from: `${header(this.invite, 'To')};tag=${PEER_TAG}`,
			to: header(this.invite, 'From'),
			callId: header(this.invite, 'Call-ID'),
			cseq: ++this.cseqNumber,
			extraHeaders,
			...content,
		});
	}
}

/**
 * The party that calls the UA: it sends the INVITE, acknowledges the answer,
 * and answers every request within the dialog.
 */
export class CallerPeer extends Peer {
	private localTag: string | undefined;

	/**
	 * Calls the UA, with the given offer, or without one if it is null.
	 */
	call(
		offer: string | null = PEER_SDP,
		{
			contentType = 'application/sdp',
			extraHeaders = [],
		}: { contentType?: string; extraHeaders?: string[] } = {}
	): void {
		this.receive(
			buildRequest('INVITE', LOCAL_CONTACT, {
				from: `<${PEER_URI}>;tag=${PEER_TAG}`,
				to: `<${LOCAL_URI}>`,
				callId: INCOMING_CALL_ID,
				cseq: ++this.cseqNumber,
				extraHeaders: [`Contact: <${PEER_CONTACT}>`, ...extraHeaders],
				contentType: offer !== null ? contentType : undefined,
				body: offer ?? undefined,
			})
		);
	}

	/**
	 * Acknowledges the answer, carrying the SDP answer if the INVITE had no
	 * offer.
	 */
	ack(answer?: string): void {
		const ok = this.responses('INVITE').find(r => status(r) === 200)!;

		this.receive(
			buildRequest('ACK', LOCAL_CONTACT, {
				from: `<${PEER_URI}>;tag=${PEER_TAG}`,
				to: header(ok, 'To'),
				callId: INCOMING_CALL_ID,
				cseq: cseq(ok).number,
				contentType: answer !== undefined ? 'application/sdp' : undefined,
				body: answer,
			})
		);
	}

	/**
	 * Whether to acknowledge the answer to the initial INVITE on its own. Off,
	 * the test calls ack().
	 */
	autoAck = true;

	protected override onRequest(request: string): void {
		this.answerInDialog(request);
	}

	protected override onResponse(response: string): void {
		if (
			method(response) === 'INVITE' &&
			status(response) === 200 &&
			header(response, 'Call-ID') === INCOMING_CALL_ID &&
			cseq(response).number === 1
		) {
			this.localTag = tag(header(response, 'To'));

			if (this.autoAck) {
				this.ack();
			}

			return;
		}

		super.onResponse(response);
	}

	protected inDialog(
		name: string,
		extraHeaders: string[],
		content: { contentType?: string; body?: string }
	): string {
		return buildRequest(name, LOCAL_CONTACT, {
			from: `<${PEER_URI}>;tag=${PEER_TAG}`,
			to: `<${LOCAL_URI}>;tag=${this.localTag}`,
			callId: INCOMING_CALL_ID,
			cseq: ++this.cseqNumber,
			extraHeaders,
			...content,
		});
	}
}

// The third party that takes a call over with an INVITE with Replaces.
export const PICKER_URI = 'sip:carol@example.com';
export const PICKER_CALL_ID = 'the-replacing-call';

/**
 * Has the third party send an INVITE that asks to replace the dialog with
 * the given Call-ID and tags, as the UA sees it.
 */
export function sendReplaces(
	socket: TestSocket,
	callId: string,
	localTag: string,
	remoteTag: string
): void {
	socket.receive(
		buildRequest('INVITE', LOCAL_CONTACT, {
			from: `<${PICKER_URI}>;tag=pickertag`,
			to: `<${LOCAL_URI}>`,
			callId: PICKER_CALL_ID,
			cseq: 1,
			extraHeaders: [
				'Contact: <sip:carol@192.0.2.3>',
				`Replaces: ${callId};from-tag=${remoteTag};to-tag=${localTag}`,
			],
			contentType: 'application/sdp',
			body: sdp(3000),
		})
	);
}

/**
 * Status codes the UA answered the INVITE with Replaces with, in order.
 */
export function replacesStatuses(socket: TestSocket): number[] {
	return socket
		.responses('INVITE')
		.filter(response => header(response, 'Call-ID') === PICKER_CALL_ID)
		.map(response => status(response));
}

/**
 * A started UA talking through the given socket.
 */
export async function startedUA(
	socket: TestSocket,
	configuration: Partial<UAConfiguration> = {}
): Promise<UA> {
	const ua = new UA({
		sockets: socket,
		uri: LOCAL_URI,
		contact_uri: LOCAL_CONTACT,
		register: false,
		...configuration,
	});

	await startUA(ua);

	return ua;
}

/**
 * Places a call to the peer and resolves once it is confirmed.
 */
export async function placeCall(
	socket: CalleePeer
): Promise<{ ua: UA; session: RTCSession }> {
	const ua = await startedUA(socket);

	const session = ua.call(PEER_URI, {
		mediaConstraints: { audio: true, video: false },
	});

	await once(session, 'confirmed');

	return { ua, session };
}

/**
 * Starts a UA, lets the peer call it with the given offer, and resolves with
 * the incoming session once it is reported.
 */
export async function receiveCall(
	socket: CallerPeer,
	offer: string | null = PEER_SDP
): Promise<{ ua: UA; session: RTCSession }> {
	const ua = await startedUA(socket);

	const reported: Promise<RTCSession> = new Promise(resolve => {
		ua.on('newRTCSession', event => resolve(event.session));
	});

	socket.call(offer);

	return { ua, session: await reported };
}

/**
 * Ends the session, if it is still up, and stops the UA.
 */
export async function finish(ua: UA, session?: RTCSession): Promise<void> {
	if (session && !session.isEnded()) {
		// A call that was not established fails rather than ends.
		const ended = Promise.race([
			once(session, 'ended'),
			once(session, 'failed'),
		]);

		session.terminate();

		await ended;
	}

	await stopUA(ua);
}
