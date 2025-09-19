;; Multi-Signature Treasury Management System for DAOs
;; A comprehensive treasury management system with proposal-based governance

;; Constants
(define-constant CONTRACT-OWNER tx-sender)
(define-constant ERR-UNAUTHORIZED (err u100))
(define-constant ERR-PROPOSAL-NOT-FOUND (err u101))
(define-constant ERR-PROPOSAL-EXPIRED (err u102))
(define-constant ERR-PROPOSAL-ALREADY-EXECUTED (err u103))
(define-constant ERR-ALREADY-VOTED (err u104))
(define-constant ERR-INSUFFICIENT-SIGNATURES (err u105))
(define-constant ERR-INVALID-AMOUNT (err u106))
(define-constant ERR-MEMBER-NOT-FOUND (err u107))
(define-constant ERR-MEMBER-ALREADY-EXISTS (err u108))
(define-constant ERR-INSUFFICIENT-FUNDS (err u109))
(define-constant ERR-INVALID-THRESHOLD (err u110))

;; Data Variables
(define-data-var next-proposal-id uint u1)
(define-data-var signature-threshold uint u3)
(define-data-var proposal-duration uint u144) ;; ~24 hours in blocks (assuming 10min blocks)

;; Data Maps
(define-map treasury-members principal bool)
(define-map member-weights principal uint)

(define-map proposals uint {
    proposer: principal,
    proposal-type: (string-ascii 20),
    recipient: principal,
    amount: uint,
    description: (string-ascii 500),
    created-at: uint,
    executed: bool,
    yes-votes: uint,
    no-votes: uint,
    total-weight-voted: uint
})

(define-map proposal-votes {proposal-id: uint, voter: principal} {
    vote: bool,
    weight: uint,
    timestamp: uint
})

(define-map pending-members principal {
    proposer: principal,
    weight: uint,
    proposal-id: uint,
    votes-for: uint,
    votes-against: uint
})

(define-map treasury-balances principal uint)

;; Initialize contract with initial members
(map-set treasury-members CONTRACT-OWNER true)
(map-set member-weights CONTRACT-OWNER u5)

;; Read-only functions

(define-read-only (get-treasury-balance (token principal))
    (default-to u0 (map-get? treasury-balances token))
)

(define-read-only (get-stx-balance)
    (stx-get-balance (as-contract tx-sender))
)

(define-read-only (is-member (account principal))
    (default-to false (map-get? treasury-members account))
)

(define-read-only (get-member-weight (account principal))
    (default-to u0 (map-get? member-weights account))
)

(define-read-only (get-signature-threshold)
    (var-get signature-threshold)
)

(define-read-only (get-proposal (proposal-id uint))
    (map-get? proposals proposal-id)
)

(define-read-only (get-proposal-vote (proposal-id uint) (voter principal))
    (map-get? proposal-votes {proposal-id: proposal-id, voter: voter})
)

(define-read-only (get-next-proposal-id)
    (var-get next-proposal-id)
)

(define-read-only (calculate-total-weight)
    (fold + (list 
        (get-member-weight CONTRACT-OWNER)
        ;; Add more members as needed
    ) u0)
)

(define-read-only (is-proposal-executable (proposal-id uint))
    (match (map-get? proposals proposal-id)
        proposal-data 
            (and 
                (not (get executed proposal-data))
                (>= (get yes-votes proposal-data) (var-get signature-threshold))
                ;; Simple time check - proposal must be at least 1 block old
                (> burn-block-height (get created-at proposal-data))
            )
        false
    )
)

;; Private functions

(define-private (get-current-time)
    burn-block-height
)

(define-private (is-proposal-active (proposal-id uint))
    (match (map-get? proposals proposal-id)
        proposal-data
            (let ((expiry-time (+ (get created-at proposal-data) (var-get proposal-duration))))
                (< (get-current-time) expiry-time))
        false
    )
)

(define-private (update-treasury-balance (token principal) (amount uint) (operation (string-ascii 10)))
    (let ((current-balance (get-treasury-balance token)))
        (if (is-eq operation "add")
            (map-set treasury-balances token (+ current-balance amount))
            (if (>= current-balance amount)
                (map-set treasury-balances token (- current-balance amount))
                false
            )
        )
    )
)

;; Public functions

(define-public (add-member (new-member principal) (weight uint))
    (begin
        (asserts! (is-member tx-sender) ERR-UNAUTHORIZED)
        (asserts! (not (is-member new-member)) ERR-MEMBER-ALREADY-EXISTS)
        (asserts! (> weight u0) (err u111))
        
        (map-set treasury-members new-member true)
        (map-set member-weights new-member weight)
        (ok true)
    )
)

(define-public (remove-member (member principal))
    (begin
        (asserts! (is-member tx-sender) ERR-UNAUTHORIZED)
        (asserts! (is-member member) ERR-MEMBER-NOT-FOUND)
        (asserts! (not (is-eq member CONTRACT-OWNER)) ERR-UNAUTHORIZED)
        
        (map-delete treasury-members member)
        (map-delete member-weights member)
        (ok true)
    )
)

(define-public (update-signature-threshold (new-threshold uint))
    (begin
        (asserts! (is-member tx-sender) ERR-UNAUTHORIZED)
        (asserts! (> new-threshold u0) ERR-INVALID-THRESHOLD)
        
        (var-set signature-threshold new-threshold)
        (ok true)
    )
)

(define-public (deposit-stx (amount uint))
    (begin
        (asserts! (> amount u0) ERR-INVALID-AMOUNT)
        (try! (stx-transfer? amount tx-sender (as-contract tx-sender)))
        (ok true)
    )
)

(define-public (create-withdrawal-proposal 
    (recipient principal) 
    (amount uint) 
    (description (string-ascii 500)))
    (let (
        (proposal-id (var-get next-proposal-id))
        (current-time (get-current-time))
    )
        (asserts! (is-member tx-sender) ERR-UNAUTHORIZED)
        (asserts! (> amount u0) ERR-INVALID-AMOUNT)
        (asserts! (>= (get-stx-balance) amount) ERR-INSUFFICIENT-FUNDS)
        
        (map-set proposals proposal-id {
            proposer: tx-sender,
            proposal-type: "withdrawal",
            recipient: recipient,
            amount: amount,
            description: description,
            created-at: current-time,
            executed: false,
            yes-votes: u0,
            no-votes: u0,
            total-weight-voted: u0
        })
        
        (var-set next-proposal-id (+ proposal-id u1))
        (ok proposal-id)
    )
)

(define-public (create-member-proposal 
    (new-member principal) 
    (weight uint) 
    (description (string-ascii 500)))
    (let (
        (proposal-id (var-get next-proposal-id))
        (current-time (get-current-time))
    )
        (asserts! (is-member tx-sender) ERR-UNAUTHORIZED)
        (asserts! (not (is-member new-member)) ERR-MEMBER-ALREADY-EXISTS)
        (asserts! (> weight u0) (err u111))
        
        (map-set proposals proposal-id {
            proposer: tx-sender,
            proposal-type: "add-member",
            recipient: new-member,
            amount: weight,
            description: description,
            created-at: current-time,
            executed: false,
            yes-votes: u0,
            no-votes: u0,
            total-weight-voted: u0
        })
        
        (var-set next-proposal-id (+ proposal-id u1))
        (ok proposal-id)
    )
)

(define-public (vote-on-proposal (proposal-id uint) (vote bool))
    (let (
        (voter-weight (get-member-weight tx-sender))
        (proposal-data (unwrap! (map-get? proposals proposal-id) ERR-PROPOSAL-NOT-FOUND))
        (current-time (get-current-time))
    )
        (asserts! (is-member tx-sender) ERR-UNAUTHORIZED)
        (asserts! (is-proposal-active proposal-id) ERR-PROPOSAL-EXPIRED)
        (asserts! (is-none (map-get? proposal-votes {proposal-id: proposal-id, voter: tx-sender})) ERR-ALREADY-VOTED)
        
        ;; Record the vote
        (map-set proposal-votes {proposal-id: proposal-id, voter: tx-sender} {
            vote: vote,
            weight: voter-weight,
            timestamp: current-time
        })
        
        ;; Update proposal vote counts
        (map-set proposals proposal-id (merge proposal-data {
            yes-votes: (if vote 
                (+ (get yes-votes proposal-data) voter-weight) 
                (get yes-votes proposal-data)),
            no-votes: (if vote 
                (get no-votes proposal-data) 
                (+ (get no-votes proposal-data) voter-weight)),
            total-weight-voted: (+ (get total-weight-voted proposal-data) voter-weight)
        }))
        
        (ok true)
    )
)

(define-public (execute-proposal (proposal-id uint))
    (let (
        (proposal-data (unwrap! (map-get? proposals proposal-id) ERR-PROPOSAL-NOT-FOUND))
        (proposal-type (get proposal-type proposal-data))
    )
        (asserts! (is-member tx-sender) ERR-UNAUTHORIZED)
        (asserts! (not (get executed proposal-data)) ERR-PROPOSAL-ALREADY-EXECUTED)
        (asserts! (>= (get yes-votes proposal-data) (var-get signature-threshold)) ERR-INSUFFICIENT-SIGNATURES)
        
        ;; Mark proposal as executed
        (map-set proposals proposal-id (merge proposal-data {executed: true}))
        
        ;; Execute based on proposal type
        (if (is-eq proposal-type "withdrawal")
            (execute-withdrawal proposal-data)
            (if (is-eq proposal-type "add-member")
                (execute-add-member proposal-data)
                (ok true) ;; Default case
            )
        )
    )
)

(define-private (execute-withdrawal (proposal-data (tuple (proposer principal) (proposal-type (string-ascii 20)) (recipient principal) (amount uint) (description (string-ascii 500)) (created-at uint) (executed bool) (yes-votes uint) (no-votes uint) (total-weight-voted uint))))
    (let (
        (recipient (get recipient proposal-data))
        (amount (get amount proposal-data))
    )
        (asserts! (>= (get-stx-balance) amount) ERR-INSUFFICIENT-FUNDS)
        (as-contract (stx-transfer? amount tx-sender recipient))
    )
)

(define-private (execute-add-member (proposal-data (tuple (proposer principal) (proposal-type (string-ascii 20)) (recipient principal) (amount uint) (description (string-ascii 500)) (created-at uint) (executed bool) (yes-votes uint) (no-votes uint) (total-weight-voted uint))))
    (let (
        (new-member (get recipient proposal-data))
        (weight (get amount proposal-data))
    )
        (map-set treasury-members new-member true)
        (map-set member-weights new-member weight)
        (ok true)
    )
)

(define-public (emergency-pause-proposal (proposal-id uint))
    (let (
        (proposal-data (unwrap! (map-get? proposals proposal-id) ERR-PROPOSAL-NOT-FOUND))
    )
        (asserts! (is-eq tx-sender CONTRACT-OWNER) ERR-UNAUTHORIZED)
        (asserts! (not (get executed proposal-data)) ERR-PROPOSAL-ALREADY-EXECUTED)
        
        ;; Mark proposal as expired by setting created-at to a very old timestamp
        (map-set proposals proposal-id (merge proposal-data {created-at: u0}))
        (ok true)
    )
)

(define-public (get-proposal-status (proposal-id uint))
    (match (map-get? proposals proposal-id)
        proposal-data (ok {
            status: (if (get executed proposal-data) 
                "executed"
                (if (is-proposal-active proposal-id)
                    "active"
                    "expired")),
            yes-votes: (get yes-votes proposal-data),
            no-votes: (get no-votes proposal-data),
            threshold-met: (>= (get yes-votes proposal-data) (var-get signature-threshold))
        })
        ERR-PROPOSAL-NOT-FOUND
    )
)