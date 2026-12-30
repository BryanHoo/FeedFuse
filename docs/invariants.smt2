; 每组都在寻找违反性质的输入。结论只适用于 invariants.md 中说明的模型和前提。
(set-logic QF_LIA)

; 1. 时间使用整数微秒。数据库的 (时间, ID) 和客户端的 (毫秒, 余下微秒, ID) 顺序相同。
(declare-const a Int)
(declare-const b Int)
(declare-const i Int)
(declare-const j Int)
(define-fun older ((t Int) (id Int) (u Int) (other Int)) Bool
  (or (< t u) (and (= t u) (< id other))))
(push 1)
(assert (distinct (older a i b j)
  (or (< (div a 1000) (div b 1000))
      (and (= (div a 1000) (div b 1000)) (older (mod a 1000) i (mod b 1000) j)))))
(check-sat)
(pop 1)

; 2. 降序序列中以本页末项为界，下一页谓词只接受后缀。
; a、i 是候选键，b、j 是边界键。用严格全序验证重复键以外的三分性。
(push 1)
(assert (distinct (older a i b j)
  (and (not (older b j a i)) (not (and (= a b) (= i j))))))
(check-sat)
(pop 1)

; 3. 归纳步。已返回的前缀和新页无交集，合并后仍是前缀，且未读后缀严格缩短。
(declare-const n Int)
(declare-const k Int)
(declare-const size Int)
(define-fun stop () Int (ite (< (+ k size) n) (+ k size) n))
(push 1)
(assert (and (<= 0 k) (< k n) (> size 0) (<= 0 i) (< i n)))
(define-fun inPage () Bool (and (>= i k) (< i stop)))
(assert (or (and (< i k) inPage)
            (distinct (or (< i k) inPage) (< i stop))
            (<= stop k) (> stop n)
            (distinct (> (- n k) size) (< stop n))))
(check-sat)
(pop 1)

; 4. 行尾单调时，t 是目标下界（超出末行时取末行）。检验二分循环保持包围且区间严格缩小。
(declare-const lo Int)
(declare-const hi Int)
(declare-const t Int)
(push 1)
(assert (and (<= 0 lo) (<= lo t) (<= t hi) (< lo hi)))
(define-fun mid () Int (div (+ lo hi) 2))
(define-fun newLo () Int (ite (< mid t) (+ mid 1) lo))
(define-fun newHi () Int (ite (< mid t) hi mid))
(assert (or (> newLo t) (> t newHi) (>= (- newHi newLo) (- hi lo))))
(check-sat)
(pop 1)

; 5. 一个未读项只有在用户相同、来源符合且未被排除时才允许写入。第二次执行不再更新该行。
(declare-const sameUser Bool)
(declare-const globalScope Bool)
(declare-const sameFeed Bool)
(declare-const excluded Bool)
(declare-const wasRead Bool)
(define-fun write ((isRead Bool)) Bool
  (and sameUser (or globalScope sameFeed) (not excluded) (not isRead)))
(define-fun nowRead () Bool (ite (write wasRead) true wasRead))
(push 1)
(assert (or (write nowRead)
            (and wasRead (not nowRead))
            (and (or (not sameUser) (and (not globalScope) (not sameFeed)) excluded)
                 (distinct nowRead wasRead))
            (and sameUser (or globalScope sameFeed) (not excluded) (not nowRead))))
(check-sat)
(pop 1)

; 6. 状态计数互斥且穷尽，汇总与直接按排队、运行、成功、失败四类的定义一致。
; 0 排队，1 运行，2 成功，3 失败。空批次约定汇总成功。
(declare-const q Int)
(declare-const r Int)
(declare-const s Int)
(declare-const f Int)
(push 1)
(assert (and (>= q 0) (>= r 0) (>= s 0) (>= f 0) (= n (+ q r s f))))
(define-fun result () Int
  (ite (< (+ s f) n) (ite (or (> r 0) (> (+ s f) 0)) 1 0) (ite (= f 0) 2 3)))
(assert (or (distinct (= result 0) (and (> n 0) (= q n)))
            (distinct (= result 1) (and (> (+ q r) 0) (< q n)))
            (distinct (= result 2) (= s n))
            (distinct (= result 3) (and (= (+ q r) 0) (> f 0)))))
(check-sat)
(pop 1)

; 7. 回放旧游标丢失微秒的反例。两行按真实键可连续翻页，截断后第二行不再满足严格小于。
(push 1)
(assert (and (= b 999) (= j 1) (= a 1) (= i 2)))
(assert (and (older a i b j) (not (older a i (* 1000 (div b 1000)) j))))
(check-sat)
(pop 1)
